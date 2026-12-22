import { getRedis, loadConfig } from '@comms/core';
import {
  and,
  asc,
  attachments,
  conversationTags,
  conversations,
  eq,
  getDb,
  messages,
  tags,
  users,
} from '@comms/db';
import type {
  CommsEvent,
  CommsEventType,
  ConversationPayload,
  MessagePayload,
} from '@comms/plugin-sdk';
import { randomUUID } from 'node:crypto';
import { contactPayload } from './subject.js';

/** The realtime events core forwards (see core/realtime.ts). Kept structural to avoid a type cycle. */
export type ForwardedRealtime =
  | { type: 'message.created'; conversationId: string; messageId: string }
  | { type: 'conversation.created'; conversationId: string }
  | { type: 'conversation.updated'; conversationId: string }
  | { type: string; conversationId?: string; messageId?: string };

function appUrl(): string | null {
  try {
    return loadConfig().appUrl;
  } catch {
    return null;
  }
}

function newEvent(type: CommsEventType, data: CommsEvent['data'], at = new Date()): CommsEvent {
  return { id: `evt_${randomUUID().replace(/-/g, '')}`, type, createdAt: at.toISOString(), data };
}

export async function conversationPayload(
  conversationId: string,
): Promise<ConversationPayload | null> {
  const db = getDb();
  const [c] = await db
    .select()
    .from(conversations)
    .where(eq(conversations.id, conversationId))
    .limit(1);
  if (!c) return null;
  const [assignee] = c.assigneeId
    ? await db
        .select({ id: users.id, name: users.name, email: users.email })
        .from(users)
        .where(eq(users.id, c.assigneeId))
        .limit(1)
    : [];
  const tagRows = await db
    .select({ name: tags.name })
    .from(conversationTags)
    .innerJoin(tags, eq(tags.id, conversationTags.tagId))
    .where(eq(conversationTags.conversationId, conversationId));
  const base = appUrl();
  return {
    id: c.id,
    number: c.number ?? null,
    url: base ? `${base.replace(/\/$/, '')}/inbox/${c.id}` : null,
    status: c.status,
    priority: c.priority,
    inboxId: c.inboxId,
    isGroup: c.isGroup,
    title: c.title,
    assignee: assignee ?? null,
    tags: tagRows.map((t) => t.name).sort(),
    contact: c.contactId ? await contactPayload(c.contactId) : null,
    createdAt: c.createdAt.toISOString(),
    lastMessageAt: c.lastMessageAt?.toISOString() ?? null,
  };
}

export async function messagePayload(
  messageId: string,
): Promise<(MessagePayload & { isNote: boolean; isReaction: boolean }) | null> {
  const db = getDb();
  const [m] = await db.select().from(messages).where(eq(messages.id, messageId)).limit(1);
  if (!m) return null;
  const [sender] = m.authorUserId
    ? await db
        .select({ id: users.id, name: users.name })
        .from(users)
        .where(eq(users.id, m.authorUserId))
        .limit(1)
    : [];
  const atts = await db
    .select({ id: attachments.id, filename: attachments.fileName, mimeType: attachments.mimeType })
    .from(attachments)
    .where(eq(attachments.messageId, messageId));
  return {
    id: m.id,
    conversationId: m.conversationId,
    direction: m.direction,
    text: m.body,
    sender: sender ?? null,
    attachments: atts,
    createdAt: m.createdAt.toISOString(),
    isNote: m.isPrivateNote,
    isReaction: Boolean(m.reactionType),
  };
}

/** Fields whose change makes a conversation.updated event worth sending. */
type Fingerprint = { status: string; priority: string; assignee: string | null; tags: string[] };

function fingerprint(c: ConversationPayload): Fingerprint {
  return { status: c.status, priority: c.priority, assignee: c.assignee?.id ?? null, tags: c.tags };
}

export function diffFingerprints(
  prev: Fingerprint,
  next: Fingerprint,
): Record<string, { from: unknown; to: unknown }> {
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  for (const k of ['status', 'priority', 'assignee'] as const) {
    if (prev[k] !== next[k]) changes[k] = { from: prev[k], to: next[k] };
  }
  if (prev.tags.join('\u0000') !== next.tags.join('\u0000'))
    changes.tags = { from: prev.tags, to: next.tags };
  return changes;
}

const FP_TTL = 60 * 24 * 3600;
const fpKey = (id: string) => `comms:integrations:conv:${id}`;

/**
 * Turn one internal realtime event into zero or more public events.
 *
 * conversation.updated fires internally for every unread-count tick; the
 * public event only fires when status, priority, assignee or tags actually
 * changed — tracked with a small fingerprint per conversation in Redis.
 */
export async function toPublicEvents(
  rt: ForwardedRealtime,
  at = new Date(),
): Promise<CommsEvent[]> {
  if (rt.type === 'message.created' && rt.messageId) {
    const msg = await messagePayload(rt.messageId);
    if (!msg || msg.isNote || msg.isReaction) return [];
    const conversation = await conversationPayload(msg.conversationId);
    if (!conversation) return [];
    // Start tracking the conversation here too, or the first status change after
    // integrations were switched on would have nothing to compare against.
    await getRedis()
      .set(fpKey(conversation.id), JSON.stringify(fingerprint(conversation)), 'EX', FP_TTL, 'NX')
      .catch(() => {});
    const { isNote: _n, isReaction: _r, ...message } = msg;
    return [
      newEvent(
        message.direction === 'inbound' ? 'message.received' : 'message.sent',
        { conversation, message },
        at,
      ),
    ];
  }

  if (
    (rt.type === 'conversation.created' || rt.type === 'conversation.updated') &&
    rt.conversationId
  ) {
    const conversation = await conversationPayload(rt.conversationId);
    if (!conversation) return [];
    const redis = getRedis();
    const next = fingerprint(conversation);
    const prevRaw = await redis.get(fpKey(conversation.id)).catch(() => null);
    await redis.set(fpKey(conversation.id), JSON.stringify(next), 'EX', FP_TTL).catch(() => {});

    if (rt.type === 'conversation.created')
      return [newEvent('conversation.created', { conversation }, at)];
    // No baseline yet (first sighting since integrations were switched on):
    // record it and stay quiet rather than guess what changed.
    if (!prevRaw) return [];
    const changes = diffFingerprints(JSON.parse(prevRaw) as Fingerprint, next);
    if (!Object.keys(changes).length) return [];
    const out = [newEvent('conversation.updated', { conversation, changes }, at)];
    if (changes.status && conversation.status === 'closed') {
      out.push(newEvent('conversation.closed', { conversation, changes }, at));
    }
    return out;
  }
  return [];
}

/** Matches an endpoint's or plugin's event filter. */
export function wants(filter: readonly string[] | undefined, type: string): boolean {
  if (!filter || filter.length === 0) return false;
  return filter.includes('*') || filter.includes(type);
}

/** The thread flattened for a CRM timeline. */
export async function conversationLog(conversationId: string) {
  const db = getDb();
  const conversation = await conversationPayload(conversationId);
  if (!conversation) return null;
  const [thread] = await db
    .select({ channel: conversations.channelType })
    .from(conversations)
    .where(eq(conversations.id, conversationId))
    .limit(1);
  const rows = await db
    .select({
      body: messages.body,
      direction: messages.direction,
      isPrivateNote: messages.isPrivateNote,
      authorType: messages.authorType,
      metadata: messages.metadata,
      reactionType: messages.reactionType,
      createdAt: messages.createdAt,
      authorName: users.name,
    })
    .from(messages)
    .leftJoin(users, eq(users.id, messages.authorUserId))
    .where(and(eq(messages.conversationId, conversationId)))
    .orderBy(asc(messages.createdAt));
  const contactName = conversation.contact?.name ?? conversation.contact?.phones[0] ?? 'Customer';
  const msgs = rows
    .filter((r) => !r.reactionType && r.body?.trim())
    // Timeline lines ("Jane marked the ticket as closed") are stored as system
    // messages; nobody said them. Automatic replies are too, but those were texted.
    .filter((r) => r.authorType !== 'system' || Boolean(r.metadata?.autoReply))
    .map((r) => ({
      at: r.createdAt.toISOString(),
      direction: (r.isPrivateNote ? 'note' : r.direction) as 'inbound' | 'outbound' | 'note',
      author: r.direction === 'inbound' ? contactName : (r.authorName ?? 'Team'),
      text: r.body!.trim(),
    }));
  return {
    conversation,
    log: {
      conversationId,
      number: conversation.number,
      subject: conversation.title || contactName,
      status: conversation.status,
      url: conversation.url,
      channel: thread?.channel,
      startedAt: msgs[0]?.at ?? conversation.createdAt,
      endedAt: msgs[msgs.length - 1]?.at ?? new Date().toISOString(),
      messages: msgs,
    },
  };
}
