import { logger } from '@comms/core';
import { runAsUser } from '@/lib/acting-user';
import { authenticateApiRequest } from '@/server/api-auth';
import { publicBaseUrlFromRequest } from '@/server/public-url';
import { CORS, resourceMetadataUrl } from '@/server/oauth/http';
import { handleBody, RPC } from '@/server/mcp/protocol';
import { ALL_TOOLS as TOOLS } from '@/server/mcp/app-tools';
import { PROMPTS } from '@/server/mcp/prompts';
import type { Access } from '@/lib/access';
import { version } from '../../../../package.json';

/**
 * Comms as an MCP server — Streamable HTTP transport, stateless JSON mode.
 *
 *   claude mcp add --transport http comms https://<your-comms>/api/mcp \
 *     --header "Authorization: Bearer comms_pat_…"
 *
 * Each POST is authenticated by its own token and answered with plain JSON;
 * there is no server-initiated stream, so GET (the optional SSE channel) is
 * refused with 405 as the spec allows.
 */
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const log = logger.child({ route: 'mcp' });

const BASE = `Comms is a shared team inbox for iMessage. Each conversation is a support ticket with a status (open, pending, snoozed, closed), a priority, an assignee and tags.
You act as the teammate who owns this token: anything you write is under their name.
Start with inbox_overview when asked what needs attention. Typical flow: list_conversations (status "active", assignee "me" or "unassigned") → get_conversation → reply → update_conversation (e.g. close it). Use bulk_update_conversations for many at once.
Anywhere a tool takes a conversationId you can also pass the ticket number people use, like "#1042".
Find people with find_contacts (name, company, phone in any format, email), then get_contact for everything about them. get_messages pages back through older history. get_report answers "how is the team doing" (response times, SLA, CSAT, AI share) for people allowed to see reports.
Times like snoozedUntil and set_follow_up accept ISO timestamps or words like "tomorrow 9am".`;

const BY_ACCESS: Record<Access, string> = {
  full: `send_reply messages a real customer by iMessage. When a person should review first, or you are unsure, use draft_reply instead (it waits in their composer) or add_internal_note. Customers who replied STOP cannot be messaged. If you sent something by mistake, cancel_message stops it while it is still in the undo window.`,
  drafts: `This connection cannot message customers. Write replies with draft_reply; a person reviews and sends them. You can still triage, tag, assign, add internal notes and update contacts.`,
  read: `This connection is read-only: you can look at conversations and contacts but not change anything.`,
};

function instructionsFor(access: Access) {
  return `${BASE}\n${BY_ACCESS[access]}`;
}

function json(body: unknown, status = 200, extra?: Record<string, string>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...CORS, ...extra },
  });
}

function rpcError(status: number, code: number, message: string, extra?: Record<string, string>) {
  return json({ jsonrpc: '2.0', id: null, error: { code, message } }, status, extra);
}

export async function POST(req: Request) {
  const auth = await authenticateApiRequest(req);
  if (!auth.ok && auth.status === 429) {
    return rpcError(429, RPC.INVALID_REQUEST, auth.message, {
      'retry-after': String(auth.retryAfterSeconds),
    });
  }
  if (!auth.ok) {
    // The resource_metadata pointer is what lets Claude/ChatGPT discover our
    // OAuth server from nothing but this URL.
    const meta = resourceMetadataUrl(await publicBaseUrlFromRequest(req));
    return rpcError(auth.status, RPC.INVALID_REQUEST, auth.message, {
      'www-authenticate': `Bearer resource_metadata="${meta}", scope="comms"`,
    });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return rpcError(400, RPC.PARSE_ERROR, 'Body must be JSON-RPC 2.0.');
  }

  const result = await runAsUser(auth.actor, () =>
    handleBody(body, {
      name: 'comms',
      version,
      instructions: instructionsFor(auth.actor.access ?? 'full'),
      tools: TOOLS,
      prompts: PROMPTS,
      access: auth.actor.access ?? 'full',
      onError: (err, tool) =>
        log.error(
          {
            tool,
            tokenId: auth.actor.tokenId,
            err: err instanceof Error ? err.message : String(err),
          },
          'mcp tool failed',
        ),
    }),
  );

  // Only notifications (or responses) in the body: nothing to answer.
  if (result === null) return new Response(null, { status: 202 });
  return json(result);
}

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}

export async function GET() {
  return new Response('This MCP server does not offer an SSE stream. POST JSON-RPC to this URL.', {
    status: 405,
    headers: { allow: 'POST' },
  });
}

export async function DELETE() {
  // Stateless: there is no session to terminate.
  return new Response(null, { status: 405, headers: { allow: 'POST' } });
}
