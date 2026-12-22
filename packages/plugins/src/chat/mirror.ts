import { randomUUID } from 'node:crypto';
import { enqueueIntegration, getRedis, loadConfig, channelLabel } from '@comms/core';
import {
  and,
  chatMessages,
  chatThreads,
  conversations,
  desc,
  eq,
  getDb,
  inboxes,
  messages,
  resolvePublicUrl,
  type ChatThread,
} from '@comms/db';
import type { CommsEvent, ConversationPayload, MessagePayload } from '@comms/plugin-sdk';
import { conversationPayload, messagePayload } from '../events.js';
import type { LoadedPlugin } from '../store.js';
import { slackAdapter } from './slack.js';
import { teamsAdapter } from './teams.js';
import { ChatSetupError, type ChatAdapter, type ConversationCard } from './types.js';

/** Comms → chat: conversations as threads in a team channel. */

export const CHAT_ADAPTERS: Record<string, ChatAdapter> = {
  slack: slackAdapter,
  teams: teamsAdapter,
};

export function chatAdapter(pluginId: string): ChatAdapter | null {
  return Object.hasOwn(CHAT_ADAPTERS, pluginId) ? CHAT_ADAPTERS[pluginId]! : null;
}

/** Messages older than this are history being imported, not news. */
const FRESH_MS = 12 * 3600_000;

/**
 * One job at a time per conversation: the first two texts from a new customer
 * arrive as two jobs, and both would find no thread and open one.
 */
async function withThreadLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const redis = getRedis();
  const name = `comms:lock:chatmirror:${key}`;
  const token = randomUUID();
  const deadline = Date.now() + 20_000;
  while (!(await redis.set(name, token, 'PX', 60_000, 'NX'))) {
    if (Date.now() > deadline) throw new Error('Another update to this thread is still running.');
    await new Promise((r) => setTimeout(r, 100));
  }
  try {
    return await fn();
  } finally {
    const release = `if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end`;
    await redis.eval(release, 1, name, token).catch(() => {});
  }
}

async function liveThread(installationId: string, conversationId: string) {
  const [row] = await getDb()
    .select()
    .from(chatThreads)
    .where(
      and(
        eq(chatThreads.installationId, installationId),
        eq(chatThreads.conversationId, conversationId),
      ),
    )
    .orderBy(desc(chatThreads.createdAt))
    .limit(1);
  return row ?? null;
}

function messageText(m: Pick<MessagePayload, 'text' | 'attachments'>): string {
  const files = m.attachments.map((a) => `📎 ${a.filename || a.mimeType || 'Attachment'}`);
  // iMessage marks where an attachment sits with U+FFFC, which shows as a box.
  const text = m.text?.replace(/\uFFFC/g, '').trim();
  return [text, ...files].filter(Boolean).join('\n') || '(empty message)';
}

function customerName(c: ConversationPayload): string {
  return (
    (c.isGroup ? c.title : null) ||
    c.contact?.name ||
    c.title ||
    c.contact?.phones[0] ||
    c.contact?.emails[0] ||
    'Unknown contact'
  );
}

async function buildCard(c: ConversationPayload, opening: string): Promise<ConversationCard> {
  const [row] = await getDb()
    .select({ inbox: inboxes.name, channel: conversations.channelType })
    .from(conversations)
    .innerJoin(inboxes, eq(inboxes.id, conversations.inboxId))
    .where(eq(conversations.id, c.id))
    .limit(1);
  const name = customerName(c);
  const address = c.isGroup ? 'Group' : (c.contact?.phones[0] ?? c.contact?.emails[0]);
  const { url, source } = await resolvePublicUrl(loadConfig());
  return {
    name,
    detail: [
      address === name ? null : address,
      row && row.channel !== 'imessage' ? channelLabel(row.channel) : null,
      row?.inbox,
      c.number ? `#${c.number}` : null,
    ]
      .filter(Boolean)
      .join(' · '),
    opening,
    status: c.status,
    priority: c.priority,
    assignee: c.assignee ? c.assignee.name || c.assignee.email : null,
    // The localhost fallback is nobody's address but the server's own.
    url: source === 'default' ? null : `${url}/inbox/${c.id}`,
  };
}

async function mirrored(installationId: string, messageId: string): Promise<boolean> {
  const row = await getDb().query.chatMessages.findFirst({
    where: and(
      eq(chatMessages.installationId, installationId),
      eq(chatMessages.messageId, messageId),
    ),
  });
  return Boolean(row);
}

async function markMirrored(installationId: string, messageId: string) {
  await getDb().insert(chatMessages).values({ installationId, messageId }).onConflictDoNothing();
}

/** The part of a public event the mirror acts on. */
export async function mirrorEvent(l: LoadedPlugin, event: CommsEvent): Promise<string> {
  const { conversation, message } = event.data;
  if (!conversation) return 'skipped';
  switch (event.type) {
    case 'message.received':
      return message ? mirrorInbound(l, message.id) : 'skipped';
    case 'message.sent':
      return message ? mirrorOutbound(l, message.id) : 'skipped';
    case 'conversation.updated':
      return refreshThread(l, conversation.id);
    default:
      return 'skipped';
  }
}

async function mirrorInbound(l: LoadedPlugin, messageId: string): Promise<string> {
  const adapter = chatAdapter(l.plugin.manifest.id)!;
  const id = l.installation.id;
  const message = await messagePayload(messageId);
  if (!message) return 'gone';
  const row = await getDb().query.messages.findFirst({
    where: eq(messages.id, messageId),
    columns: { sentAt: true, createdAt: true },
  });
  if (Date.now() - (row?.sentAt ?? row?.createdAt ?? new Date()).getTime() > FRESH_MS) return 'old';

  return withThreadLock(`${id}:${message.conversationId}`, async () => {
    if (await mirrored(id, messageId)) return 'already mirrored';
    const conversation = await conversationPayload(message.conversationId);
    if (!conversation) return 'gone';
    const text = messageText(message);
    const thread = await liveThread(id, conversation.id);

    // A closed conversation that comes back opens a new thread: a reply deep in
    // last month's would never be seen in the channel.
    if (thread && !thread.closedAt) {
      await adapter.postReply(l.ctx, thread, {
        author: customerName(conversation),
        from: 'customer',
        text,
      });
    } else {
      const conv = await getDb().query.conversations.findFirst({
        where: eq(conversations.id, conversation.id),
        columns: { kind: true },
      });
      const automated = conv?.kind === 'otp' || conv?.kind === 'automated';
      if (automated && !l.ctx.settings.includeAutomated) return 'automated';
      const ref = await adapter.postRoot(l.ctx, await buildCard(conversation, text));
      await getDb()
        .insert(chatThreads)
        .values({
          installationId: id,
          conversationId: conversation.id,
          ...ref,
          opening: text,
        })
        .onConflictDoNothing();
    }
    await markMirrored(id, messageId);
    return thread && !thread.closedAt ? 'replied' : 'opened';
  });
}

/** How long to look again after an unsent reply: 4s, 8s … then every 10 minutes for a day or so. */
function recheckDelay(tries: number) {
  return Math.min(600_000, 4000 * 2 ** tries);
}
const MAX_TRIES = 150;

/**
 * Mirror a reply once it has really left. The event fires when a reply is
 * queued, and until the undo window closes (or a scheduled time comes, or the
 * Mac is back online) it may still be cancelled, so this checks again later
 * instead of telling the channel something that didn't happen.
 */
export async function mirrorOutbound(
  l: LoadedPlugin,
  messageId: string,
  tries = 0,
): Promise<string> {
  const adapter = chatAdapter(l.plugin.manifest.id)!;
  const id = l.installation.id;
  const row = await getDb().query.messages.findFirst({ where: eq(messages.id, messageId) });
  if (!row || row.isPrivateNote) return 'gone';

  if (row.status === 'queued' || row.status === 'sending') {
    if (tries >= MAX_TRIES) return 'gave up';
    const scheduled = row.scheduledFor ? row.scheduledFor.getTime() - Date.now() : 0;
    await enqueueIntegration(
      {
        type: 'chatMessage',
        installationId: id,
        messageId,
        // Waiting for a scheduled time isn't a failed try.
        tries: scheduled > 0 ? tries : tries + 1,
      },
      { delay: scheduled > 0 ? scheduled + 4000 : recheckDelay(tries), ...CHAT_JOB_OPTS },
    );
    return 'waiting';
  }

  return withThreadLock(`${id}:${row.conversationId}`, async () => {
    if (await mirrored(id, messageId)) return 'already mirrored';
    const origin = (row.metadata as { origin?: MessageOrigin }).origin;
    const fromHere = origin?.installationId === id ? origin : null;
    // A reply typed in an older thread is confirmed in that thread.
    const thread = fromHere ?? (await liveThread(id, row.conversationId));
    // Outbound never opens a thread, or one campaign would flood the channel.
    if (!thread) return 'no thread';

    if (row.status === 'failed') {
      await adapter.postReply(l.ctx, thread, {
        author: 'Comms',
        from: 'comms',
        text: `⚠️ Not delivered: “${(row.body ?? '').slice(0, 120)}”${row.error ? `\n${row.error}` : ''}`,
      });
    } else if (fromHere) {
      await adapter.markSent?.(l.ctx, thread, fromHere.externalId);
    } else if (row.authorType === 'system' && !row.metadata.autoReply) {
      // A timeline line, such as a booking or an order from another app. Nobody
      // said it to the customer, so it must not read as a reply.
      await adapter.postReply(l.ctx, thread, {
        author: 'Comms',
        from: 'comms',
        text: row.body ?? '',
      });
    } else {
      const message = await messagePayload(messageId);
      if (!message) return 'gone';
      await adapter.postReply(l.ctx, thread, {
        author: message.sender?.name || (row.metadata.autopilot ? 'Autopilot' : 'Your team'),
        from: 'team',
        text: messageText(message),
      });
    }
    await markMirrored(id, messageId);
    return row.status === 'failed' ? 'failure posted' : 'mirrored';
  });
}

/** Where a message typed in a chat tool came from (messages.metadata.origin). */
export interface MessageOrigin {
  installationId: string;
  channelId: string;
  threadId: string;
  externalId: string;
}

/** Redraw the card with the current status and assignee. */
export async function refreshThread(l: LoadedPlugin, conversationId: string): Promise<string> {
  const adapter = chatAdapter(l.plugin.manifest.id)!;
  return withThreadLock(`${l.installation.id}:${conversationId}`, async () => {
    const thread = await liveThread(l.installation.id, conversationId);
    if (!thread) return 'no thread';
    const conversation = await conversationPayload(conversationId);
    if (!conversation) return 'gone';
    if (conversation.status === 'closed' && !thread.closedAt) await setClosed(thread);
    await adapter.updateRoot(
      l.ctx,
      thread,
      await buildCard(conversation, thread.opening ?? '(no text)'),
    );
    return 'refreshed';
  });
}

async function setClosed(thread: ChatThread) {
  await getDb()
    .update(chatThreads)
    .set({ closedAt: new Date() })
    .where(eq(chatThreads.id, thread.id));
}

export const CHAT_JOB_OPTS = {
  attempts: 7,
  backoff: { type: 'exponential' as const, delay: 4000 },
};

/** Setup problems are the admin's to fix: show them on the app rather than retry. */
export function isSetupError(err: unknown): err is ChatSetupError {
  return err instanceof ChatSetupError;
}
