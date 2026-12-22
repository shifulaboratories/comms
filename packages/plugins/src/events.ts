import { getRedis, loadConfig } from '@comms/core';
import {
  and,
  asc,
  attachments,
  contacts,
  conversationTags,
  conversations,
  desc,
  eq,
  getDb,
  isNotNull,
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
  | { type: 'message.updated'; conversationId: string; messageId: string }
  | { type: 'contact.created' | 'contact.updated'; contactId: string }
  | { type: string; conversationId?: string; messageId?: string; contactId?: string };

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
    status: m.status,
    ...(m.status === 'failed' ? { error: m.error ?? null } : {}),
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
const failedKey = (id: string) => `comms:integrations:failed:${id}`;

/** conversation.updated plus the narrower events its changes imply. */
export function eventsForChanges(
  conversation: ConversationPayload,
  changes: Record<string, { from: unknown; to: unknown }>,
  at: Date,
): CommsEvent[] {
  const out = [newEvent('conversation.updated', { conversation, changes }, at)];
  if (changes.status && conversation.status === 'closed') {
    out.push(newEvent('conversation.closed', { conversation, changes }, at));
  }
  if (changes.assignee) {
    out.push(
      newEvent(
        'conversation.assigned',
        { conversation, changes: { assignee: changes.assignee } },
        at,
      ),
    );
  }
  if (changes.tags) {
    const before = new Set((changes.tags.from as string[]) ?? []);
    const added = ((changes.tags.to as string[]) ?? []).filter((t) => !before.has(t));
    if (added.length) {
      out.push(
        newEvent(
          'conversation.tagged',
          { conversation, changes: { tags: { ...changes.tags, added } } },
          at,
        ),
      );
    }
  }
  return out;
}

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
    if (!msg || msg.isReaction) return [];
    const conversation = await conversationPayload(msg.conversationId);
    if (!conversation) return [];
    // Start tracking the conversation here too, or the first status change after
    // integrations were switched on would have nothing to compare against.
    await getRedis()
      .set(fpKey(conversation.id), JSON.stringify(fingerprint(conversation)), 'EX', FP_TTL, 'NX')
      .catch(() => {});
    const { isNote, isReaction: _r, ...message } = msg;
    if (isNote) return [newEvent('note.created', { conversation, message }, at)];
    return [
      newEvent(
        message.direction === 'inbound' ? 'message.received' : 'message.sent',
        { conversation, message },
        at,
      ),
    ];
  }

  if (rt.type === 'message.updated' && rt.messageId) {
    // Fires for every delivered/read tick; only failures become public, once each.
    const [row] = await getDb()
      .select({ status: messages.status, isNote: messages.isPrivateNote })
      .from(messages)
      .where(eq(messages.id, rt.messageId))
      .limit(1);
    if (!row || row.status !== 'failed' || row.isNote) return [];
    const first = await getRedis()
      .set(failedKey(rt.messageId), '1', 'EX', FP_TTL, 'NX')
      .catch(() => 'OK');
    if (first !== 'OK') return [];
    const msg = await messagePayload(rt.messageId);
    if (!msg || msg.direction !== 'outbound') return [];
    const conversation = await conversationPayload(msg.conversationId);
    if (!conversation) return [];
    const { isNote: _n, isReaction: _r, ...message } = msg;
    return [newEvent('message.failed', { conversation, message }, at)];
  }

  if ((rt.type === 'contact.created' || rt.type === 'contact.updated') && rt.contactId) {
    const contact = await contactPayload(rt.contactId);
    if (!contact) return [];
    return [newEvent(rt.type, { contact }, at)];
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
    return eventsForChanges(conversation, changes, at);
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

/**
 * Up to `limit` realistic events of one type, built from recent data — the
 * "sample" automation tools show while someone maps fields (Zapier's
 * performList, Make's and n8n's test step). Falls back to a made-up example
 * on an empty workspace so field mapping still works.
 */
export async function sampleEvents(type: CommsEventType, limit = 3): Promise<CommsEvent[]> {
  const db = getDb();
  const at = new Date();
  const out: CommsEvent[] = [];
  if (type.startsWith('message.') || type === 'note.created') {
    const where =
      type === 'message.received'
        ? and(eq(messages.direction, 'inbound'), eq(messages.isPrivateNote, false))
        : type === 'message.sent'
          ? and(eq(messages.direction, 'outbound'), eq(messages.isPrivateNote, false))
          : type === 'message.failed'
            ? and(eq(messages.status, 'failed'), eq(messages.isPrivateNote, false))
            : eq(messages.isPrivateNote, true);
    const rows = await db
      .select({ id: messages.id })
      .from(messages)
      .where(where)
      .orderBy(desc(messages.createdAt))
      .limit(limit);
    for (const r of rows) {
      const msg = await messagePayload(r.id);
      if (!msg || msg.isReaction) continue;
      const conversation = await conversationPayload(msg.conversationId);
      if (!conversation) continue;
      const { isNote: _n, isReaction: _r, ...message } = msg;
      out.push(newEvent(type, { conversation, message }, new Date(message.createdAt)));
    }
  } else if (type.startsWith('contact.')) {
    const rows = await db
      .select({ id: contacts.id })
      .from(contacts)
      .orderBy(desc(contacts.createdAt))
      .limit(limit);
    for (const r of rows) {
      const contact = await contactPayload(r.id);
      if (contact) out.push(newEvent(type, { contact }, at));
    }
  } else {
    const rows = await db
      .select({ id: conversations.id })
      .from(conversations)
      .where(
        type === 'conversation.closed'
          ? eq(conversations.status, 'closed')
          : type === 'conversation.assigned'
            ? isNotNull(conversations.assigneeId)
            : undefined,
      )
      .orderBy(desc(conversations.lastMessageAt))
      .limit(limit);
    for (const r of rows) {
      const conversation = await conversationPayload(r.id);
      if (!conversation) continue;
      const changes: CommsEvent['data']['changes'] =
        type === 'conversation.assigned'
          ? { assignee: { from: null, to: conversation.assignee?.id ?? null } }
          : type === 'conversation.tagged'
            ? { tags: { from: [], to: conversation.tags, added: conversation.tags } }
            : type === 'conversation.closed' || type === 'conversation.updated'
              ? { status: { from: 'open', to: conversation.status } }
              : undefined;
      out.push(newEvent(type, { conversation, ...(changes ? { changes } : {}) }, at));
    }
  }
  return out.length ? out : [exampleEvent(type, at)];
}

/** A made-up event of the given type, for empty workspaces and docs. */
export function exampleEvent(type: CommsEventType, at = new Date()): CommsEvent {
  const iso = at.toISOString();
  const contact = {
    id: 'ctc_example',
    name: 'Jamie Rivera',
    company: 'Fern & Co.',
    emails: ['jamie@example.com'],
    phones: ['+15555550123'],
    attributes: {},
  };
  const conversation = {
    id: 'cnv_example',
    number: 1042,
    url: null,
    status: type === 'conversation.closed' ? 'closed' : 'open',
    priority: 'normal',
    inboxId: 'inb_example',
    isGroup: false,
    title: null,
    assignee:
      type === 'conversation.assigned'
        ? { id: 'usr_example', name: 'Alex Kim', email: 'alex@example.com' }
        : null,
    tags: type === 'conversation.tagged' ? ['vip'] : [],
    contact,
    createdAt: iso,
    lastMessageAt: iso,
  };
  const outbound = type === 'message.sent' || type === 'message.failed' || type === 'note.created';
  const message = {
    id: 'msg_example',
    conversationId: conversation.id,
    direction: (outbound ? 'outbound' : 'inbound') as 'inbound' | 'outbound',
    text:
      type === 'note.created'
        ? 'Called them back, they want the blue one.'
        : outbound
          ? 'Your order shipped today!'
          : 'Hi, is my order on the way?',
    sender: outbound ? { id: 'usr_example', name: 'Alex Kim' } : null,
    attachments: [],
    createdAt: iso,
    status: type === 'message.failed' ? 'failed' : outbound ? 'delivered' : 'received',
    ...(type === 'message.failed' ? { error: 'Not registered with iMessage.' } : {}),
  };
  const data: CommsEvent['data'] = type.startsWith('contact.')
    ? { contact }
    : type.startsWith('message.') || type === 'note.created'
      ? { conversation, message }
      : type === 'conversation.assigned'
        ? { conversation, changes: { assignee: { from: null, to: 'usr_example' } } }
        : type === 'conversation.tagged'
          ? { conversation, changes: { tags: { from: [], to: ['vip'], added: ['vip'] } } }
          : type === 'conversation.created'
            ? { conversation }
            : { conversation, changes: { status: { from: 'open', to: conversation.status } } };
  return { id: 'evt_example', type, createdAt: iso, data };
}
