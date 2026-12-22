import {
  createHash,
  createPublicKey,
  verify as verifySignature,
  type JsonWebKey,
} from 'node:crypto';
import type { PluginContext } from '@comms/plugin-sdk';
import {
  ChatSetupError,
  SNOOZE_CHOICES,
  clip,
  statusLine,
  type ChatAdapter,
  type ConversationCard,
  type ExternalPerson,
  type ThreadRef,
} from './types.js';

/**
 * Microsoft Teams through the Bot Connector REST API. There is no Bot
 * Framework SDK here on purpose: Comms needs four calls and one JWT check.
 */

/** Teams' global endpoint, used until Teams tells us the regional one. */
const DEFAULT_SERVICE_URL = 'https://smba.trafficmanager.net/teams';
const LOGIN = 'https://login.microsoftonline.com';
const BOT_KEYS = 'https://login.botframework.com/v1/.well-known/keys';
const BOT_ISSUER = 'https://api.botframework.com';

const setting = (ctx: PluginContext, key: string) => String(ctx.settings[key] ?? '').trim();

// ---- Outgoing calls ---------------------------------------------------------------

/** Kept in memory rather than ctx.storage, which is not encrypted. */
const tokens = new Map<string, { token: string; expires: number }>();

async function botToken(ctx: PluginContext): Promise<string> {
  const [tenant, appId, secret] = ['tenantId', 'appId', 'appSecret'].map((k) => setting(ctx, k));
  if (!tenant || !appId || !secret) {
    throw new ChatSetupError('Enter the tenant ID, app ID and client secret.');
  }
  const key = createHash('sha256').update(`${tenant}:${appId}:${secret}`).digest('hex');
  const cached = tokens.get(key);
  if (cached && cached.expires > Date.now()) return cached.token;
  const res = await ctx.fetch(`${LOGIN}/${encodeURIComponent(tenant)}/oauth2/v2.0/token`, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: appId,
      client_secret: secret,
      scope: 'https://api.botframework.com/.default',
    }),
  });
  const json = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    expires_in?: number;
    error_description?: string;
  };
  if (!res.ok || !json.access_token) {
    const why = json.error_description?.split(/\r?\n/)[0] ?? `HTTP ${res.status}`;
    if (res.status === 400 || res.status === 401) {
      throw new ChatSetupError(`Microsoft rejected the app’s credentials: ${why}`);
    }
    throw new Error(`Microsoft sign-in failed: ${why}`);
  }
  tokens.set(key, {
    token: json.access_token,
    expires: Date.now() + ((json.expires_in ?? 3600) - 300) * 1000,
  });
  return json.access_token;
}

async function serviceUrl(ctx: PluginContext): Promise<string> {
  const saved = await ctx.storage.get<string>('serviceUrl');
  return (saved || DEFAULT_SERVICE_URL).replace(/\/$/, '');
}

/** Teams names its regional endpoint on every activity. Only call with one from a verified token. */
export async function rememberServiceUrl(ctx: PluginContext, url: string): Promise<void> {
  if ((await ctx.storage.get<string>('serviceUrl')) !== url) {
    await ctx.storage.set('serviceUrl', url);
  }
}

async function call<T>(
  ctx: PluginContext,
  method: 'GET' | 'POST' | 'PUT',
  path: string,
  body?: unknown,
): Promise<T> {
  const [base, token] = [await serviceUrl(ctx), await botToken(ctx)];
  const res = await ctx.fetch(`${base}/v3/conversations${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  if (res.ok) return (text ? JSON.parse(text) : {}) as T;
  let why = `HTTP ${res.status}`;
  try {
    const e = (JSON.parse(text) as { error?: { message?: string } }).error;
    if (e?.message) why = e.message;
  } catch {
    /* not JSON */
  }
  if (res.status === 401 || res.status === 403 || res.status === 404) {
    throw new ChatSetupError(
      `Teams refused (${why}). Check that the Comms app is added to the team that owns the channel.`,
    );
  }
  throw new Error(`Teams: ${why}`);
}

// ---- Channel and threads -------------------------------------------------------------

/** Accepts "Get link to channel" from Teams, or the bare 19:…@thread.tacv2 id. */
export function parseTeamsChannel(input: string): string | null {
  const raw = input.trim();
  const fromLink = raw.match(/\/l\/channel\/([^/?#]+)/i)?.[1];
  let id = raw;
  try {
    id = decodeURIComponent(fromLink ?? raw);
  } catch {
    return null;
  }
  return /^19:[^\s;/]+@thread\.(tacv2|skype)$/.test(id) ? id : null;
}

export function teamsChannel(ctx: PluginContext): string {
  const id = parseTeamsChannel(setting(ctx, 'channel'));
  if (!id) {
    throw new ChatSetupError(
      'That is not a Teams channel link. In Teams, open the channel’s ⋯ menu and choose “Get link to channel”.',
    );
  }
  return id;
}

/** `19:abc@thread.tacv2;messageid=123` → its two halves. */
export function parseTeamsThread(conversationId: string): ThreadRef | null {
  const m = conversationId.match(/^([^;]+);messageid=(\d+)$/i);
  return m ? { channelId: m[1]!, threadId: m[2]! } : null;
}

const threadPath = (t: ThreadRef) =>
  `/${encodeURIComponent(`${t.channelId};messageid=${t.threadId}`)}/activities`;

// ---- Text ------------------------------------------------------------------------------

const ENTITIES: Record<string, string> = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  '#39': "'",
};

/** A Teams message as plain text, without the @mention of the bot itself. */
export function teamsToPlain(activity: {
  text?: string;
  recipient?: { id?: string };
  entities?: { type?: string; text?: string; mentioned?: { id?: string } }[];
}): string {
  let text = activity.text ?? '';
  for (const e of activity.entities ?? []) {
    if (e.type === 'mention' && e.text && e.mentioned?.id === activity.recipient?.id) {
      text = text.replace(e.text, '');
    }
  }
  return text
    .replace(/<at[^>]*>(.*?)<\/at>/gi, '$1')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/&(nbsp|amp|lt|gt|quot|#39);/g, (_, e: string) => ENTITIES[e]!)
    .trim();
}

/** Teams renders message text as Markdown; a customer's characters should stay as typed. */
export function escapeTeams(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/([\\*_~`#[\]])/g, '\\$1')
    .replace(/\n/g, '\n\n');
}

// ---- Cards -------------------------------------------------------------------------------

export function teamsCard(card: ConversationCard) {
  const submit = (title: string, comms: string, extra: Record<string, unknown> = {}) => ({
    type: 'Action.Submit',
    title,
    data: { comms, ...extra },
  });
  // RichTextBlock shows text as is; TextBlock would read it as Markdown.
  const line = (text: string, style: Record<string, unknown> = {}) => ({
    type: 'RichTextBlock',
    inlines: [{ type: 'TextRun', text, ...style }],
  });
  return {
    type: 'message',
    summary: clip(`${card.name}: ${card.opening}`, 200),
    attachments: [
      {
        contentType: 'application/vnd.microsoft.card.adaptive',
        content: {
          type: 'AdaptiveCard',
          $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
          version: '1.4',
          msteams: { width: 'Full' },
          body: [
            line(card.name, { weight: 'Bolder', size: 'Medium' }),
            { ...line(card.detail, { isSubtle: true, size: 'Small' }), spacing: 'None' },
            line(clip(card.opening, 5000)),
            line(statusLine(card), { isSubtle: true, size: 'Small' }),
          ],
          actions: [
            submit('Assign to me', 'assign'),
            ...(card.status === 'closed'
              ? [submit('Reopen', 'reopen')]
              : [
                  {
                    type: 'Action.ShowCard',
                    title: 'Snooze',
                    card: {
                      type: 'AdaptiveCard',
                      actions: SNOOZE_CHOICES.map((c) =>
                        submit(c.label, 'snooze', { minutes: c.minutes }),
                      ),
                    },
                  },
                  submit('Close', 'close'),
                ]),
            ...(card.url
              ? [{ type: 'Action.OpenUrl', title: 'Open in Comms', url: card.url }]
              : []),
          ],
        },
      },
    ],
  };
}

export const teamsAdapter: ChatAdapter = {
  id: 'teams',
  name: 'Microsoft Teams',

  async postRoot(ctx, card) {
    const channelId = teamsChannel(ctx);
    const res = await call<{ id: string; activityId?: string }>(ctx, 'POST', '', {
      isGroup: true,
      bot: { id: `28:${setting(ctx, 'appId')}` },
      tenantId: setting(ctx, 'tenantId'),
      channelData: { channel: { id: channelId }, tenant: { id: setting(ctx, 'tenantId') } },
      activity: teamsCard(card),
    });
    const threadId = parseTeamsThread(res.id)?.threadId ?? res.activityId;
    if (!threadId) throw new Error('Teams did not say which thread it created.');
    return { channelId, threadId };
  },

  async updateRoot(ctx, thread, card) {
    await call(ctx, 'PUT', `${threadPath(thread)}/${encodeURIComponent(thread.threadId)}`, {
      id: thread.threadId,
      ...teamsCard(card),
    });
  },

  async postReply(ctx, thread, reply) {
    const text = escapeTeams(clip(reply.text, 12_000));
    await call(ctx, 'POST', threadPath(thread), {
      type: 'message',
      textFormat: 'markdown',
      text:
        reply.from === 'comms'
          ? text
          : `**${escapeTeams(reply.author)}**${reply.from === 'team' ? ' (Comms)' : ''}\n\n${text}`,
    });
  },
  // No markSent: bots can't add reactions in Teams.
};

/** Fails with a readable reason when the app isn't in the channel's team. */
export async function teamsChannelMembers(ctx: PluginContext): Promise<void> {
  await call(ctx, 'GET', `/${encodeURIComponent(teamsChannel(ctx))}/pagedmembers?pageSize=50`);
}

// ---- People -----------------------------------------------------------------------------

export async function teamsPerson(
  ctx: PluginContext,
  teamOrConversationId: string,
  userId: string,
): Promise<ExternalPerson> {
  const m = await call<{
    id: string;
    name?: string;
    email?: string;
    userPrincipalName?: string;
    tenantId?: string;
    userRole?: string;
  }>(
    ctx,
    'GET',
    `/${encodeURIComponent(teamOrConversationId)}/members/${encodeURIComponent(userId)}`,
  );
  // Guests keep an "#EXT#" sign-in name in this tenant; the email is their own organisation's.
  const guest = m.userRole === 'guest' || Boolean(m.userPrincipalName?.includes('#EXT#'));
  const member = m.tenantId?.toLowerCase() === setting(ctx, 'tenantId').toLowerCase() && !guest;
  return {
    id: userId,
    name: m.name ?? null,
    email: member ? ((m.email || m.userPrincipalName)?.toLowerCase() ?? null) : null,
  };
}

// ---- Incoming requests ---------------------------------------------------------------------

type BotKey = JsonWebKey & { kid?: string; endorsements?: string[] };
let keyCache: { keys: BotKey[]; at: number } | null = null;

async function botKey(kid: string, f: typeof fetch): Promise<BotKey | undefined> {
  const find = () => keyCache?.keys.find((k) => k.kid === kid);
  const age = keyCache ? Date.now() - keyCache.at : Infinity;
  // Daily, or sooner for a key we haven't seen, but not on every forged request.
  if (age > 24 * 3600_000 || (!find() && age > 60_000)) {
    const res = await f(BOT_KEYS, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(`Could not fetch Microsoft’s signing keys (${res.status}).`);
    keyCache = { keys: ((await res.json()) as { keys: BotKey[] }).keys, at: Date.now() };
  }
  return find();
}

/** Tests only. */
export function _resetTeamsCaches() {
  keyCache = null;
  tokens.clear();
}

/**
 * Is this request really from Teams, for this bot? The checks are Microsoft's list:
 * https://learn.microsoft.com/azure/bot-service/rest-api/bot-framework-rest-connector-authentication
 */
export async function verifyTeamsRequest(
  authorization: string | null,
  activity: { serviceUrl?: string; channelId?: string },
  appId: string,
  f: typeof fetch = fetch,
  now = Date.now(),
): Promise<boolean> {
  const jwt = authorization?.match(/^Bearer (\S+)$/i)?.[1];
  const [head, payload, signature, ...rest] = jwt?.split('.') ?? [];
  if (!head || !payload || !signature || rest.length || !appId) return false;
  let header: { alg?: string; kid?: string };
  let claims: { iss?: string; aud?: string; exp?: number; nbf?: number; serviceurl?: string };
  try {
    const json = (s: string) => JSON.parse(Buffer.from(s, 'base64url').toString('utf8'));
    header = json(head);
    claims = json(payload);
  } catch {
    return false;
  }
  if (header?.alg !== 'RS256' || !header.kid || !claims) return false;
  const skew = 300;
  const t = now / 1000;
  if (claims.iss !== BOT_ISSUER || claims.aud !== appId) return false;
  if (typeof claims.exp !== 'number' || claims.exp + skew < t) return false;
  if (typeof claims.nbf === 'number' && claims.nbf - skew > t) return false;
  if (!claims.serviceurl || claims.serviceurl !== activity.serviceUrl) return false;
  if (activity.channelId !== 'msteams') return false;

  const key = await botKey(header.kid, f);
  if (!key?.endorsements?.includes('msteams')) return false;
  return verifySignature(
    'RSA-SHA256',
    Buffer.from(`${head}.${payload}`),
    createPublicKey({ key, format: 'jwk' }),
    Buffer.from(signature, 'base64url'),
  );
}

// ---- App package ------------------------------------------------------------------------------

/** Path of the route that receives messages and button clicks. */
export const TEAMS_MESSAGES_PATH = '/api/integrations/teams/messages';

/** manifest.json for the app package an admin uploads to Teams. */
export function teamsManifest(appId: string) {
  const site = 'https://github.com/shifulaboratories/comms';
  return {
    $schema:
      'https://developer.microsoft.com/en-us/json-schemas/teams/v1.19/MicrosoftTeams.schema.json',
    manifestVersion: '1.19',
    version: '1.0.0',
    id: appId,
    developer: {
      name: 'Comms',
      websiteUrl: site,
      privacyUrl: `${site}#readme`,
      termsOfUseUrl: `${site}/blob/main/LICENSE`,
    },
    name: { short: 'Comms', full: 'Comms team inbox' },
    description: {
      short: 'Customer texts in a channel. Reply to text back.',
      full: 'New customer conversations from Comms appear as posts in a channel. A reply to the post is sent to the customer, so the app reads replies in the teams it is added to. Buttons assign, snooze and close the conversation.',
    },
    icons: { color: 'color.png', outline: 'outline.png' },
    accentColor: '#18181B',
    bots: [{ botId: appId, scopes: ['team'], supportsFiles: false, isNotificationOnly: false }],
    validDomains: [],
    // Without this a bot only hears messages that @mention it.
    webApplicationInfo: { id: appId, resource: `api://comms-${appId}` },
    authorization: {
      permissions: {
        resourceSpecific: [{ name: 'ChannelMessage.Read.Group', type: 'Application' }],
      },
    },
  };
}
