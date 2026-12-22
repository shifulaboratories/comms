import { createHmac, timingSafeEqual } from 'node:crypto';
import type { PluginContext } from '@comms/plugin-sdk';
import {
  ChatSetupError,
  SNOOZE_CHOICES,
  clip,
  statusLine,
  type ChatAdapter,
  type ConversationCard,
  type ExternalPerson,
} from './types.js';

/** Overridable for GovSlack (https://slack-gov.com/api) and for tests. */
function apiBase() {
  return (process.env.SLACK_API_URL?.trim() || 'https://slack.com/api').replace(/\/$/, '');
}

/** Slack errors that mean "fix the setup", not "try again". */
const SETUP_ERRORS: Record<string, string> = {
  invalid_auth: 'Slack rejected the bot token. Copy it again from OAuth & Permissions.',
  not_authed: 'Slack rejected the bot token. Copy it again from OAuth & Permissions.',
  token_revoked: 'The Slack bot token was revoked. Reinstall the Slack app and copy the new one.',
  token_expired: 'The Slack bot token expired. Reinstall the Slack app and copy the new one.',
  account_inactive: 'The Slack app was removed from the workspace. Install it again.',
  missing_scope:
    'The Slack app is missing a permission. Create it again from the button in Comms, or reinstall it.',
  channel_not_found:
    'Slack can’t find that channel. For a private channel, type /invite @Comms in it first.',
  not_in_channel: 'The Slack app is not in that channel. Type /invite @Comms in it.',
  is_archived: 'That Slack channel is archived.',
};

export async function slackCall<T = Record<string, unknown>>(
  ctx: PluginContext,
  method: string,
  body: Record<string, unknown>,
  token = String(ctx.settings.botToken ?? ''),
): Promise<T> {
  // Form encoding: every Web API method takes it, several reads don't take JSON.
  const form = new URLSearchParams();
  for (const [k, v] of Object.entries(body)) {
    if (v !== undefined) form.set(k, typeof v === 'string' ? v : JSON.stringify(v));
  }
  for (let attempt = 0; ; attempt++) {
    const res = await ctx.fetch(`${apiBase()}/${method}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
      body: form,
    });
    if (res.status === 429) {
      const wait = Number(res.headers.get('retry-after') ?? 1);
      // A short wait is cheaper than a failed job; a long one is the queue's business.
      if (attempt < 2 && wait <= 5) {
        await new Promise((r) => setTimeout(r, wait * 1000));
        continue;
      }
      throw new Error(`Slack is rate limiting Comms (${method}).`);
    }
    if (!res.ok) throw new Error(`Slack ${res.status} (${method})`);
    const json = (await res.json()) as { ok: boolean; error?: string } & T;
    if (json.ok) return json;
    const error = json.error ?? 'unknown_error';
    if (SETUP_ERRORS[error]) throw new ChatSetupError(SETUP_ERRORS[error]);
    throw new Error(`Slack: ${error} (${method})`);
  }
}

// ---- Channel --------------------------------------------------------------------

const CHANNEL_ID = /^[CG][A-Z0-9]{7,}$/;

/** The id of the channel in settings, joining it if it's public. Cached until the setting changes. */
export async function slackChannel(ctx: PluginContext): Promise<string> {
  const wanted = String(ctx.settings.channel ?? '')
    .trim()
    .replace(/^#/, '');
  if (!wanted) throw new ChatSetupError('Choose a Slack channel.');
  const cached = await ctx.storage.get<{ wanted: string; id: string }>('channel');
  if (cached?.wanted === wanted) return cached.id;

  let id = CHANNEL_ID.test(wanted) ? wanted : null;
  let cursor = '';
  while (!id) {
    const page = await slackCall<{
      channels: { id: string; name: string }[];
      response_metadata?: { next_cursor?: string };
    }>(ctx, 'conversations.list', {
      types: 'public_channel,private_channel',
      exclude_archived: 'true',
      limit: '1000',
      cursor,
    });
    id = page.channels.find((c) => c.name === wanted.toLowerCase())?.id ?? null;
    cursor = page.response_metadata?.next_cursor ?? '';
    if (!cursor) break;
  }
  if (!id) throw new ChatSetupError(SETUP_ERRORS.channel_not_found);
  // Replies are only delivered to a member. Private channels refuse this: there
  // someone has to /invite the app, and posting says so if they haven't.
  await slackCall(ctx, 'conversations.join', { channel: id }).catch((err: Error) =>
    ctx.log.info('could not join the channel', { err: err.message }),
  );
  await ctx.storage.set('channel', { wanted, id });
  return id;
}

// ---- Text -----------------------------------------------------------------------

/** Customer text must not ping @channel or fake a link. */
export function escapeSlack(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

interface RichNode {
  type: string;
  text?: string;
  url?: string;
  name?: string;
  unicode?: string;
  user_id?: string;
  style?: string;
  indent?: number;
  elements?: RichNode[];
}

/**
 * A Slack message as the plain text a customer should receive.
 *
 * The `text` field spells emoji as `:tada:` and links as `<url|label>`, which
 * is not something to text anybody, so the rich text blocks (which carry the
 * real characters) win whenever they're there.
 */
export function slackToPlain(
  message: { text?: string; blocks?: unknown[] },
  nameOf: (userId: string) => string = () => '',
): string {
  const rich = (message.blocks as RichNode[] | undefined)?.filter((b) => b.type === 'rich_text');
  if (rich?.length) {
    const inline = (n: RichNode): string => {
      switch (n.type) {
        case 'text':
          return n.text ?? '';
        case 'link':
          return n.text && n.text !== n.url ? `${n.text} (${n.url})` : (n.url ?? '');
        case 'emoji':
          return n.unicode
            ? String.fromCodePoint(...n.unicode.split('-').map((c) => parseInt(c, 16)))
            : `:${n.name}:`;
        case 'user':
          return n.user_id ? nameOf(n.user_id) : '';
        default:
          return '';
      }
    };
    const line = (n: RichNode) => (n.elements ?? []).map(inline).join('');
    const block = (n: RichNode): string =>
      n.type === 'rich_text_list'
        ? (n.elements ?? [])
            .map(
              (item, i) =>
                `${'  '.repeat(n.indent ?? 0)}${n.style === 'ordered' ? `${i + 1}.` : '•'} ${line(item)}`,
            )
            .join('\n')
        : line(n);
    return rich
      .flatMap((b) => b.elements ?? [])
      .map((n) => block(n).replace(/\n$/, ''))
      .join('\n')
      .trim();
  }
  return (message.text ?? '')
    .replace(/<@([A-Z0-9]+)(?:\|[^>]*)?>/g, (_, id: string) => nameOf(id))
    .replace(/<#[A-Z0-9]+\|([^>]*)>/g, '#$1')
    .replace(/<![^>]*>/g, '')
    .replace(/<([^|>]+)\|([^>]+)>/g, (_, url: string, label: string) =>
      label === url || url === `mailto:${label}` || url.endsWith(`//${label}`)
        ? label
        : `${label} (${url})`,
    )
    .replace(/<([^>]+)>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .trim();
}

// ---- Cards ----------------------------------------------------------------------

export function slackCard(card: ConversationCard) {
  const button = (action: string, text: string, extra: Record<string, unknown> = {}) => ({
    type: 'button',
    action_id: `comms_${action}`,
    text: { type: 'plain_text', text },
    ...extra,
  });
  const closed = card.status === 'closed';
  return {
    text: `${escapeSlack(card.name)}: ${escapeSlack(clip(card.opening, 300))}`,
    blocks: [
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: `*${escapeSlack(card.name).replace(/\*/g, '')}*\n${escapeSlack(card.detail)}`,
        },
      },
      // plain_text, so a customer's asterisks and underscores stay as typed.
      { type: 'section', text: { type: 'plain_text', text: clip(card.opening, 2900) } },
      {
        type: 'context',
        elements: [{ type: 'mrkdwn', text: escapeSlack(statusLine(card)) }],
      },
      {
        type: 'actions',
        elements: [
          button('assign', 'Assign to me'),
          ...(closed
            ? [button('reopen', 'Reopen')]
            : [
                {
                  type: 'static_select',
                  action_id: 'comms_snooze',
                  placeholder: { type: 'plain_text', text: 'Snooze' },
                  options: SNOOZE_CHOICES.map((c) => ({
                    text: { type: 'plain_text', text: c.label },
                    value: String(c.minutes),
                  })),
                },
                button('close', 'Close'),
              ]),
          ...(card.url ? [button('open', 'Open in Comms', { url: card.url })] : []),
        ],
      },
    ],
  };
}

export const slackAdapter: ChatAdapter = {
  id: 'slack',
  name: 'Slack',

  async postRoot(ctx, card) {
    const channel = await slackChannel(ctx);
    try {
      const res = await slackCall<{ ts: string; channel: string }>(ctx, 'chat.postMessage', {
        channel,
        unfurl_links: 'false',
        unfurl_media: 'false',
        ...slackCard(card),
      });
      return { channelId: res.channel, threadId: res.ts };
    } catch (err) {
      // The channel may have been recreated, or the app only just invited.
      if (err instanceof ChatSetupError) await ctx.storage.delete('channel');
      throw err;
    }
  },

  async updateRoot(ctx, thread, card) {
    await slackCall(ctx, 'chat.update', {
      channel: thread.channelId,
      ts: thread.threadId,
      ...slackCard(card),
    });
  },

  async postReply(ctx, thread, reply) {
    await slackCall(ctx, 'chat.postMessage', {
      channel: thread.channelId,
      thread_ts: thread.threadId,
      text: escapeSlack(clip(reply.text, 12_000)),
      mrkdwn: 'false',
      unfurl_links: 'false',
      unfurl_media: 'false',
      ...(reply.from === 'comms'
        ? {}
        : {
            username: reply.from === 'customer' ? reply.author : `${reply.author} (Comms)`,
            icon_emoji: reply.from === 'customer' ? ':speech_balloon:' : ':outbox_tray:',
          }),
    });
  },

  async markSent(ctx, thread, externalMessageId) {
    await slackCall(ctx, 'reactions.add', {
      channel: thread.channelId,
      timestamp: externalMessageId,
      name: 'white_check_mark',
    }).catch((err: Error) => {
      if (!err.message.includes('already_reacted')) throw err;
    });
  },
};

// ---- People ---------------------------------------------------------------------

async function slackTeamId(ctx: PluginContext): Promise<string> {
  const token = String(ctx.settings.botToken ?? '');
  const key = createHmac('sha256', 'comms').update(token).digest('hex').slice(0, 16);
  const cached = await ctx.storage.get<{ key: string; id: string }>('team');
  if (cached?.key === key) return cached.id;
  const { team_id } = await slackCall<{ team_id: string }>(ctx, 'auth.test', {});
  await ctx.storage.set('team', { key, id: team_id });
  return team_id;
}

export async function slackPerson(ctx: PluginContext, userId: string): Promise<ExternalPerson> {
  const [{ user }, teamId] = await Promise.all([
    slackCall<{
      user: {
        id: string;
        team_id?: string;
        name?: string;
        deleted?: boolean;
        is_bot?: boolean;
        is_stranger?: boolean;
        is_restricted?: boolean;
        profile?: { real_name?: string; display_name?: string; email?: string };
      };
    }>(ctx, 'users.info', { user: userId }),
    slackTeamId(ctx),
  ]);
  const member =
    user.team_id === teamId &&
    !user.deleted &&
    !user.is_bot &&
    !user.is_stranger &&
    !user.is_restricted;
  return {
    id: user.id,
    name: user.profile?.display_name || user.profile?.real_name || user.name || null,
    email: member ? (user.profile?.email?.toLowerCase() ?? null) : null,
  };
}

// ---- Request signing ---------------------------------------------------------------

/** https://docs.slack.dev/authentication/verifying-requests-from-slack */
export function signSlackRequest(secret: string, timestamp: string, body: string): string {
  return `v0=${createHmac('sha256', secret).update(`v0:${timestamp}:${body}`).digest('hex')}`;
}

export function verifySlackRequest(
  secrets: string[],
  headers: { timestamp: string | null; signature: string | null },
  body: string,
  now = Date.now(),
): boolean {
  const { timestamp, signature } = headers;
  if (!timestamp || !signature || !/^\d+$/.test(timestamp)) return false;
  if (Math.abs(now / 1000 - Number(timestamp)) > 300) return false;
  const given = Buffer.from(signature);
  return secrets.some((secret) => {
    if (!secret) return false;
    const expected = Buffer.from(signSlackRequest(secret, timestamp, body));
    return expected.length === given.length && timingSafeEqual(expected, given);
  });
}

// ---- App manifest ------------------------------------------------------------------

/** Path of the route that receives events and button clicks. */
export const SLACK_EVENTS_PATH = '/api/integrations/slack/events';

/**
 * The Slack app each workspace creates for itself. With `baseUrl` null it uses
 * Socket Mode, where Comms dials out to Slack and needs no public address.
 */
export function slackManifest(baseUrl: string | null) {
  const url = baseUrl ? `${baseUrl.replace(/\/$/, '')}${SLACK_EVENTS_PATH}` : null;
  return {
    display_information: {
      name: 'Comms',
      description: 'Customer texts in a channel. Reply in the thread to text back.',
      background_color: '#18181b',
    },
    features: { bot_user: { display_name: 'Comms', always_online: true } },
    oauth_config: {
      scopes: {
        bot: [
          'chat:write',
          'chat:write.customize',
          'channels:read',
          'channels:join',
          'channels:history',
          'groups:read',
          'groups:history',
          'reactions:write',
          'users:read',
          'users:read.email',
        ],
      },
    },
    settings: {
      event_subscriptions: {
        ...(url ? { request_url: url } : {}),
        bot_events: ['message.channels', 'message.groups'],
      },
      interactivity: { is_enabled: true, ...(url ? { request_url: url } : {}) },
      org_deploy_enabled: false,
      socket_mode_enabled: !url,
      token_rotation_enabled: false,
    },
  };
}

export function slackCreateUrl(baseUrl: string | null): string {
  return `https://api.slack.com/apps?new_app=1&manifest_json=${encodeURIComponent(JSON.stringify(slackManifest(baseUrl)))}`;
}
