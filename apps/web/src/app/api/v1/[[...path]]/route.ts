import { logger } from '@comms/core';
import { runAsUser } from '@/lib/acting-user';
import { authenticateApiRequest } from '@/server/api-auth';
import { publicBaseUrlFromRequest } from '@/server/public-url';
import { ALL_TOOLS } from '@/server/mcp/app-tools';
import { ToolError } from '@/server/mcp/protocol';
import { refusalFor, toolAllowed } from '@/lib/access';
import {
  coerceQuery,
  matchRoute,
  openApiDocument,
  statusForError,
  ROUTES,
} from '@/server/rest/routes';
import {
  createWebhook,
  deleteWebhook,
  hookSamples,
  listHooks,
  subscribeHook,
  unsubscribeHook,
  listWebhooks,
  rotateWebhook,
  testWebhook,
  updateWebhook,
  webhookDeliveries,
} from '@/server/actions/apps';
import { version } from '../../../../../package.json';

/**
 * Comms REST API v1.
 *
 *   curl -H "Authorization: Bearer comms_pat_…" https://<your-comms>/api/v1/conversations?assignee=me
 *
 * Every route runs one of the MCP tools as the token's owner (see
 * server/rest/routes.ts), so it is exactly as capable — and exactly as
 * permission-bound — as that person in the app. The API is inert until
 * someone creates a token: nothing to switch off.
 */
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const log = logger.child({ route: 'api-v1' });

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, PATCH, DELETE, OPTIONS',
  'access-control-allow-headers': 'authorization, content-type',
};

function json(body: unknown, status = 200, extra?: Record<string, string>) {
  return new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...CORS, ...extra },
  });
}

function error(status: number, message: string, extra?: Record<string, string>) {
  return json({ error: { status, message } }, status, extra);
}

const TOOL_BY_NAME = new Map(ALL_TOOLS.map((t) => [t.name, t]));

async function handle(req: Request, ctx: { params: Promise<{ path?: string[] }> }) {
  const segments = (await ctx.params).path ?? [];
  const url = new URL(req.url);

  // Public, unauthenticated discovery.
  if (
    req.method === 'GET' &&
    (segments.length === 0 || (segments.length === 1 && segments[0] === 'openapi.json'))
  ) {
    const base = await publicBaseUrlFromRequest(req);
    if (segments.length === 0) {
      return json({
        name: 'Comms API',
        version: 'v1',
        openapi: `${base}/api/v1/openapi.json`,
        auth: 'Authorization: Bearer <personal API token from Settings → API & MCP>',
        routes: ROUTES.map((r) => `${r.method} /api/v1${r.path}`),
      });
    }
    const schemas = Object.fromEntries(
      ALL_TOOLS.map((t) => [t.name, { description: t.description, inputSchema: t.inputSchema }]),
    );
    return json(openApiDocument(base, version, schemas));
  }

  const match = matchRoute(req.method, segments);
  if (!match) return error(404, `No route for ${req.method} /api/v1/${segments.join('/')}.`);
  if ('allowed' in match)
    return error(405, `Use ${match.allowed.join(' or ')}.`, { allow: match.allowed.join(', ') });

  const auth = await authenticateApiRequest(req);
  if (!auth.ok && auth.status === 429) {
    return error(429, auth.message, { 'retry-after': String(auth.retryAfterSeconds) });
  }
  if (!auth.ok) return error(auth.status, auth.message, { 'www-authenticate': 'Bearer' });

  let body: Record<string, unknown> = {};
  if (req.method === 'POST' || req.method === 'PATCH') {
    const text = await req.text();
    if (text.trim()) {
      try {
        const parsed = JSON.parse(text);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
          return error(400, 'Body must be a JSON object.');
        body = parsed as Record<string, unknown>;
      } catch {
        return error(400, 'Body must be JSON.');
      }
    }
  }

  const { route, params } = match;
  return runAsUser(auth.actor, async () => {
    try {
      if (route.hook) {
        const tokenId = auth.actor.tokenId;
        if (!tokenId) return error(403, 'Subscriptions need an API token or connected app.');
        switch (route.hook) {
          case 'list':
            return json({ hooks: await listHooks(tokenId) });
          case 'subscribe': {
            const events =
              typeof body.event === 'string'
                ? [body.event]
                : Array.isArray(body.events)
                  ? body.events.map(String)
                  : [];
            const r = await subscribeHook({
              url: String(body.url ?? body.target_url ?? body.hookUrl ?? ''),
              events,
              source: typeof body.source === 'string' ? body.source : null,
              ownerTokenId: tokenId,
            });
            return r.ok
              ? json({ id: r.endpoint.id, hook: r.endpoint, secret: r.secret }, 201)
              : error(400, r.error);
          }
          case 'unsubscribe': {
            const r = await unsubscribeHook(params.hookId ?? '', tokenId);
            return r.ok ? json(null, 204) : error(404, r.error);
          }
          case 'sample': {
            const r = await hookSamples(url.searchParams.get('event') ?? '');
            return r.ok ? json(r.events) : error(400, r.error);
          }
        }
      }
      if (route.webhook) {
        const id = params.webhookId ?? '';
        switch (route.webhook) {
          case 'list':
            return json({ webhooks: await listWebhooks() });
          case 'create': {
            const r = await createWebhook({
              url: String(body.url ?? ''),
              events: Array.isArray(body.events) ? body.events.map(String) : ['*'],
              description: typeof body.description === 'string' ? body.description : undefined,
            });
            return r.ok
              ? json({ webhook: r.endpoint, secret: r.secret }, 201)
              : error(400, r.error);
          }
          case 'update': {
            const r = await updateWebhook(id, {
              url: typeof body.url === 'string' ? body.url : undefined,
              events: Array.isArray(body.events) ? body.events.map(String) : undefined,
              description: typeof body.description === 'string' ? body.description : undefined,
              enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
            });
            return r.ok ? json({ webhook: r.endpoint }) : error(statusForError(r.error), r.error);
          }
          case 'delete': {
            const r = await deleteWebhook(id);
            return r.ok ? json(null, 204) : error(404, r.error);
          }
          case 'test': {
            const r = await testWebhook(id);
            return r.ok
              ? json({ delivered: true, status: r.status })
              : json({ delivered: false, error: r.error }, 200);
          }
          case 'rotate': {
            const r = await rotateWebhook(id);
            return r.ok ? json({ secret: r.secret }) : error(404, r.error);
          }
          case 'deliveries':
            return json({ deliveries: await webhookDeliveries(id) });
        }
      }

      const tool = TOOL_BY_NAME.get(route.tool!);
      if (!tool) return error(500, 'Route misconfigured.');
      const access = auth.actor.access ?? 'full';
      if (!toolAllowed(tool, access)) return error(403, refusalFor(access));
      const args =
        req.method === 'GET' || req.method === 'DELETE'
          ? coerceQuery(
              url.searchParams,
              tool.inputSchema as { properties?: Record<string, { type?: unknown }> },
            )
          : body;
      const result = await tool.handler({ ...args, ...params });
      return json(result, route.status ?? 200);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (err instanceof ToolError) return error(statusForError(message), message);
      if (
        /^Forbidden/.test(message) ||
        /viewing as another user/i.test(message) ||
        /^This connection (is read-only|can write drafts)/.test(message)
      )
        return error(403, message);
      if (message === 'NEXT_REDIRECT') return error(401, 'Authorization required.');
      log.error(
        { path: url.pathname, tokenId: auth.actor.tokenId, err: message },
        'api request failed',
      );
      return error(500, 'Internal error.');
    }
  });
}

export const GET = handle;
export const POST = handle;
export const PATCH = handle;
export const DELETE = handle;

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}
