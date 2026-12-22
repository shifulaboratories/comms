/**
 * The public REST API (`/api/v1`), described as data.
 *
 * Each route maps an HTTP method + path onto one of the MCP tools, so the
 * REST API, the MCP server and the UI share one implementation and one
 * permission model: a request runs as the token's owner, through the same
 * server actions the app uses. Pure (no server imports) so it can be tested
 * and turned into an OpenAPI document without a database.
 */

export type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'DELETE';

export interface RestRoute {
  method: HttpMethod;
  /** Path below /api/v1 with `:params`. */
  path: string;
  summary: string;
  tag: 'Conversations' | 'Messages' | 'Workspace' | 'Contacts' | 'Apps' | 'Webhooks';
  /** The tool it calls; webhook routes are handled directly. */
  tool?: string;
  /** Webhook routes: which handler. */
  webhook?: 'list' | 'create' | 'update' | 'delete' | 'test' | 'rotate' | 'deliveries';
  /** REST hook routes (Zapier, Make, n8n): which handler. */
  hook?: 'list' | 'subscribe' | 'unsubscribe' | 'sample';
  status?: number;
}

export const ROUTES: RestRoute[] = [
  {
    method: 'GET',
    path: '/me',
    summary: 'The teammate this token acts as',
    tag: 'Workspace',
    tool: 'whoami',
  },
  {
    method: 'GET',
    path: '/inboxes',
    summary: 'List inboxes (one per number)',
    tag: 'Workspace',
    tool: 'list_inboxes',
  },
  {
    method: 'GET',
    path: '/teammates',
    summary: 'List active teammates',
    tag: 'Workspace',
    tool: 'list_teammates',
  },
  { method: 'GET', path: '/tags', summary: 'List tags', tag: 'Workspace', tool: 'list_tags' },
  { method: 'GET', path: '/macros', summary: 'List macros', tag: 'Workspace', tool: 'list_macros' },
  {
    method: 'GET',
    path: '/overview',
    summary: 'Counts of what needs doing',
    tag: 'Workspace',
    tool: 'inbox_overview',
  },

  {
    method: 'GET',
    path: '/conversations',
    summary: 'List conversations',
    tag: 'Conversations',
    tool: 'list_conversations',
  },
  {
    method: 'GET',
    path: '/conversations/search',
    summary: 'Full-text search',
    tag: 'Conversations',
    tool: 'search_conversations',
  },
  {
    method: 'POST',
    path: '/conversations',
    summary: 'Message someone new',
    tag: 'Conversations',
    tool: 'start_conversation',
    status: 201,
  },
  {
    method: 'POST',
    path: '/conversations/bulk',
    summary: 'Change status, priority, assignee or snooze on many conversations',
    tag: 'Conversations',
    tool: 'bulk_update_conversations',
  },
  {
    method: 'GET',
    path: '/conversations/:conversationId',
    summary: 'Read a conversation and its recent messages',
    tag: 'Conversations',
    tool: 'get_conversation',
  },
  {
    method: 'PATCH',
    path: '/conversations/:conversationId',
    summary: 'Change status, priority, assignee or snooze',
    tag: 'Conversations',
    tool: 'update_conversation',
  },
  {
    method: 'POST',
    path: '/conversations/:conversationId/tags',
    summary: 'Add or remove tags',
    tag: 'Conversations',
    tool: 'tag_conversation',
  },
  {
    method: 'POST',
    path: '/conversations/:conversationId/messages',
    summary: 'Send a reply',
    tag: 'Messages',
    tool: 'send_reply',
    status: 201,
  },
  {
    method: 'POST',
    path: '/conversations/:conversationId/draft',
    summary: 'Save a reply as a draft for a person to send',
    tag: 'Messages',
    tool: 'draft_reply',
  },
  {
    method: 'POST',
    path: '/conversations/:conversationId/follow-up',
    summary: 'Follow up if the customer has not replied by a time',
    tag: 'Conversations',
    tool: 'set_follow_up',
  },
  {
    method: 'GET',
    path: '/contacts/:contactId',
    summary: 'Read a contact',
    tag: 'Contacts',
    tool: 'get_contact',
  },
  {
    method: 'PATCH',
    path: '/contacts/:contactId',
    summary: 'Name a contact, set company or notes, remember a fact',
    tag: 'Contacts',
    tool: 'update_contact',
  },
  {
    method: 'POST',
    path: '/conversations/:conversationId/notes',
    summary: 'Add an internal note',
    tag: 'Messages',
    tool: 'add_internal_note',
    status: 201,
  },
  {
    method: 'POST',
    path: '/conversations/:conversationId/macros',
    summary: 'Apply a macro',
    tag: 'Messages',
    tool: 'apply_macro',
  },

  {
    method: 'GET',
    path: '/conversations/:conversationId/messages',
    summary: 'Page back through a conversation (pass olderCursor as before)',
    tag: 'Messages',
    tool: 'get_messages',
  },
  {
    method: 'POST',
    path: '/conversations/:conversationId/messages/:messageId/reactions',
    summary: 'Send or remove an iMessage tapback',
    tag: 'Messages',
    tool: 'react_to_message',
  },
  {
    method: 'POST',
    path: '/conversations/:conversationId/mark',
    summary: 'Mark read or unread, mute, pin',
    tag: 'Conversations',
    tool: 'mark_conversation',
  },
  {
    method: 'POST',
    path: '/conversations/:conversationId/shared-draft/send',
    summary: "Approve and send a teammate's shared draft",
    tag: 'Messages',
    tool: 'send_shared_draft',
  },
  {
    method: 'DELETE',
    path: '/messages/:messageId',
    summary: 'Cancel a scheduled reply, or one still in its undo window',
    tag: 'Messages',
    tool: 'cancel_message',
  },
  {
    method: 'GET',
    path: '/scheduled',
    summary: 'Scheduled replies, follow-ups and snoozes',
    tag: 'Workspace',
    tool: 'list_scheduled',
  },
  {
    method: 'GET',
    path: '/drafts',
    summary: 'Your drafts and shared drafts',
    tag: 'Messages',
    tool: 'list_drafts',
  },
  {
    method: 'GET',
    path: '/reports',
    summary: 'Team report: volume, response times, SLA, CSAT, AI share',
    tag: 'Workspace',
    tool: 'get_report',
  },
  {
    method: 'GET',
    path: '/contacts',
    summary: 'Find contacts by name, company, phone or email',
    tag: 'Contacts',
    tool: 'find_contacts',
  },

  {
    method: 'GET',
    path: '/conversations/:conversationId/apps',
    summary: 'What connected apps know about the contact',
    tag: 'Apps',
    tool: 'lookup_customer',
  },
  {
    method: 'GET',
    path: '/contacts/:contactId/apps',
    summary: 'What connected apps know about a contact',
    tag: 'Apps',
    tool: 'lookup_customer',
  },

  {
    method: 'GET',
    path: '/hooks',
    summary: 'List the event subscriptions this token made (admin)',
    tag: 'Webhooks',
    hook: 'list',
  },
  {
    method: 'POST',
    path: '/hooks',
    summary:
      'Subscribe a URL to events (REST hooks for Zapier, Make, n8n). Removed when the token is revoked or the URL answers 410.',
    tag: 'Webhooks',
    hook: 'subscribe',
    status: 201,
  },
  {
    method: 'GET',
    path: '/hooks/sample',
    summary: 'Recent example events of one type, for mapping fields in an automation tool',
    tag: 'Webhooks',
    hook: 'sample',
  },
  {
    method: 'DELETE',
    path: '/hooks/:hookId',
    summary: 'Unsubscribe (only the token that subscribed can)',
    tag: 'Webhooks',
    hook: 'unsubscribe',
    status: 204,
  },

  {
    method: 'GET',
    path: '/webhooks',
    summary: 'List webhook endpoints (admin)',
    tag: 'Webhooks',
    webhook: 'list',
  },
  {
    method: 'POST',
    path: '/webhooks',
    summary: 'Create a webhook endpoint (admin). The signing secret is returned once.',
    tag: 'Webhooks',
    webhook: 'create',
    status: 201,
  },
  {
    method: 'PATCH',
    path: '/webhooks/:webhookId',
    summary: 'Update a webhook endpoint (admin)',
    tag: 'Webhooks',
    webhook: 'update',
  },
  {
    method: 'DELETE',
    path: '/webhooks/:webhookId',
    summary: 'Delete a webhook endpoint (admin)',
    tag: 'Webhooks',
    webhook: 'delete',
  },
  {
    method: 'POST',
    path: '/webhooks/:webhookId/test',
    summary: 'Send a signed test event (admin)',
    tag: 'Webhooks',
    webhook: 'test',
  },
  {
    method: 'POST',
    path: '/webhooks/:webhookId/rotate-secret',
    summary: 'Rotate the signing secret (admin)',
    tag: 'Webhooks',
    webhook: 'rotate',
  },
  {
    method: 'GET',
    path: '/webhooks/:webhookId/deliveries',
    summary: 'Recent delivery attempts (admin)',
    tag: 'Webhooks',
    webhook: 'deliveries',
  },
];

export interface MatchedRoute {
  route: RestRoute;
  params: Record<string, string>;
}

/** Literal segments beat params, so /conversations/search never reads as an id. */
export function matchRoute(
  method: string,
  segments: string[],
): MatchedRoute | { allowed: HttpMethod[] } | null {
  const candidates: { route: RestRoute; params: Record<string, string>; score: number }[] = [];
  for (const route of ROUTES) {
    const parts = route.path.split('/').filter(Boolean);
    if (parts.length !== segments.length) continue;
    const params: Record<string, string> = {};
    let score = 0;
    let ok = true;
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i]!;
      const s = segments[i]!;
      if (p.startsWith(':')) params[p.slice(1)] = decodeURIComponent(s);
      else if (p === s) score++;
      else {
        ok = false;
        break;
      }
    }
    if (ok) candidates.push({ route, params, score });
  }
  if (!candidates.length) return null;
  const best = Math.max(...candidates.map((c) => c.score));
  const top = candidates.filter((c) => c.score === best);
  const hit = top.find((c) => c.route.method === method);
  if (hit) return { route: hit.route, params: hit.params };
  return { allowed: [...new Set(top.map((c) => c.route.method))] };
}

/**
 * Query-string values are strings; tools want booleans, numbers and arrays.
 * Coerce using the tool's JSON schema so `?unreadOnly=true&limit=10&priority=high,urgent`
 * means what it says.
 */
export function coerceQuery(
  query: URLSearchParams,
  schema: { properties?: Record<string, { type?: unknown }> } | undefined,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const props = schema?.properties ?? {};
  for (const key of new Set(query.keys())) {
    const all = query.getAll(key);
    const raw = all[all.length - 1] ?? '';
    const t = props[key]?.type;
    const types = Array.isArray(t) ? t : [t];
    if (types.includes('array'))
      out[key] = all
        .flatMap((v) => v.split(','))
        .map((v) => v.trim())
        .filter(Boolean);
    else if (types.includes('boolean')) out[key] = raw === 'true' || raw === '1';
    else if (types.includes('integer') || types.includes('number')) out[key] = Number(raw);
    else if (types.includes('null') && raw === 'null') out[key] = null;
    else out[key] = raw;
  }
  return out;
}

/** Map a tool error message to an HTTP status. */
export function statusForError(message: string): number {
  if (/^Forbidden|permission|not allowed|viewing as another user/i.test(message)) return 403;
  if (/^No (conversation|contact|macro|tag|such|message|active teammate)|not found/i.test(message))
    return 404;
  return 400;
}

/** OpenAPI 3.1 for the routes, built from the tools' own input schemas. */
export function openApiDocument(
  baseUrl: string,
  version: string,
  toolSchemas: Record<string, { description: string; inputSchema: Record<string, unknown> }>,
) {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const r of ROUTES) {
    const oaPath = r.path.replace(/:([a-zA-Z]+)/g, '{$1}');
    const pathParams = [...r.path.matchAll(/:([a-zA-Z]+)/g)].map((m) => m[1]!);
    const tool = r.tool ? toolSchemas[r.tool] : undefined;
    const props = { ...((tool?.inputSchema.properties as Record<string, unknown>) ?? {}) };
    for (const p of pathParams) delete props[p];
    const parameters: unknown[] = pathParams.map((name) => ({
      name,
      in: 'path',
      required: true,
      schema: { type: 'string' },
    }));
    let requestBody: unknown;
    if (r.hook === 'sample') {
      parameters.push({
        name: 'event',
        in: 'query',
        required: true,
        schema: { type: 'string', description: 'An event type, e.g. message.received' },
      });
    } else if (r.method === 'GET' || r.method === 'DELETE') {
      for (const [name, schema] of Object.entries(props))
        parameters.push({ name, in: 'query', schema });
    } else if (r.hook === 'subscribe') {
      requestBody = {
        required: true,
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                url: { type: 'string', format: 'uri', description: 'Where to POST events' },
                event: { type: 'string', description: 'One event type (or use events)' },
                events: { type: 'array', items: { type: 'string' } },
                source: { type: 'string', enum: ['zapier', 'make', 'n8n', 'api'] },
              },
              required: ['url'],
            },
          },
        },
      };
    } else if (r.webhook === 'create' || r.webhook === 'update') {
      requestBody = {
        required: r.webhook === 'create',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                url: { type: 'string', format: 'uri' },
                events: {
                  type: 'array',
                  items: { type: 'string' },
                  description: 'Event types or ["*"]',
                },
                description: { type: 'string' },
                ...(r.webhook === 'update' ? { enabled: { type: 'boolean' } } : {}),
              },
              ...(r.webhook === 'create' ? { required: ['url', 'events'] } : {}),
            },
          },
        },
      };
    } else if (Object.keys(props).length) {
      const required = ((tool?.inputSchema.required as string[]) ?? []).filter(
        (k) => !pathParams.includes(k),
      );
      requestBody = {
        required: required.length > 0,
        content: {
          'application/json': {
            schema: { type: 'object', properties: props, ...(required.length ? { required } : {}) },
          },
        },
      };
    }
    paths[oaPath] ??= {};
    paths[oaPath][r.method.toLowerCase()] = {
      summary: r.summary,
      description: tool?.description,
      tags: [r.tag],
      parameters,
      ...(requestBody ? { requestBody } : {}),
      responses: {
        [String(r.status ?? 200)]: {
          description: 'OK',
          content: { 'application/json': { schema: { type: 'object' } } },
        },
        '400': {
          description: 'Invalid request',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
        },
        '401': { description: 'Missing or invalid token' },
        '403': { description: 'The token’s owner lacks the permission' },
        '404': { description: 'Not found' },
      },
    };
  }
  return {
    openapi: '3.1.0',
    info: {
      title: 'Comms API',
      version,
      description:
        'The Comms REST API. Authenticate with a personal API token (Settings → API & MCP) as `Authorization: Bearer comms_pat_…`. Requests act as the token’s owner, with their permissions. Webhook deliveries are signed with `Comms-Signature: t=…,v1=…` (HMAC-SHA256 of "t.body"); verify them with `verifySignature` from @comms/plugin-sdk.',
    },
    servers: [{ url: `${baseUrl.replace(/\/$/, '')}/api/v1` }],
    security: [{ bearer: [] }],
    components: {
      securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } },
      schemas: {
        Error: {
          type: 'object',
          properties: {
            error: {
              type: 'object',
              properties: { message: { type: 'string' }, status: { type: 'integer' } },
            },
          },
        },
      },
    },
    paths,
  };
}
