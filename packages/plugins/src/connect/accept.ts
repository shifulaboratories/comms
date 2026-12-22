import {
  enqueueIntegration,
  enqueueOutbound,
  isStorageEnabled,
  logger,
  newTempGuid,
  normalizeAddress,
  phoneMatchKey,
  publishEvent,
  putObject,
  signalContactChange,
  sniffFormat,
} from '@comms/core';
import {
  and,
  attachments,
  channelConnections,
  connectMessages,
  connectThreads,
  contactIdentities,
  contacts,
  conversations,
  desc,
  eq,
  getDb,
  gte,
  isNull,
  messages,
  or,
  sql,
  type ConnectConnection,
} from '@comms/db';
import { apiFor } from './api.js';
import { downloadFile } from './download.js';
import { refusalFor } from './guard.js';
import { ADAPTERS } from './providers/index.js';
import { PROVIDER_NAME, type ConnectSettings, type ExternalMessage } from './types.js';

const log = logger.child({ module: 'connect' });

type Conversation = typeof conversations.$inferSelect;
type Tx = Parameters<Parameters<ReturnType<typeof getDb>['transaction']>[0]>[0];

/** What we could not or will not send, in words the other side can show. */
class Refused extends Error {}

interface File {
  bytes: Uint8Array;
  fileName: string;
  mimeType: string;
}

/**
 * Send a message someone wrote on the other side.
 *
 * Safe to call again with the same message: their id is claimed in the same
 * transaction that queues it, so a redelivered webhook finds the claim.
 * A refusal is recorded and reported back rather than thrown.
 */
export async function acceptExternal(
  connection: ConnectConnection,
  message: ExternalMessage,
): Promise<'sent' | 'duplicate' | 'refused' | 'ignored'> {
  const db = getDb();
  const seen = await db.query.connectMessages.findFirst({
    where: and(
      eq(connectMessages.connectionId, connection.id),
      eq(connectMessages.externalId, message.externalId),
    ),
  });
  if (seen) {
    if (seen.messageId) await requeue(seen.conversationId, message.externalId);
    return 'duplicate';
  }

  // A thread we did not open (a website chat, say) is none of our business.
  const threadOnly = connection.provider === 'zendesk';
  const linked = await linkedConversation(connection.id, message);
  if (!linked && threadOnly) return 'ignored';
  if (linked) await assertNotOurOwn(connection.id, linked.id, message.text);

  let result: Awaited<ReturnType<typeof queue>>;
  try {
    if (!connection.enabled || !connection.inboxId)
      throw new Refused(
        `Not sent: ${PROVIDER_NAME[connection.provider]} is switched off in Comms (Settings → Admin → Apps).`,
      );
    const { text, files } = await collectFiles(connection, message);
    if (!text && !files.length) throw new Refused('Not sent: the message was empty.');
    result = await queue(connection, connection.inboxId, message, linked, text, files);
  } catch (err) {
    if (!(err instanceof Refused)) throw err;
    result = { refusal: err.message };
  }
  if (result === 'duplicate') return 'duplicate';

  if ('refusal' in result) {
    const [row] = await db
      .insert(connectMessages)
      .values({
        connectionId: connection.id,
        conversationId: linked?.id ?? null,
        direction: 'in',
        externalId: message.externalId,
        error: result.refusal,
      })
      .onConflictDoNothing()
      .returning({ id: connectMessages.id });
    log.info({ connectionId: connection.id, reason: result.refusal }, 'outside message refused');
    if (row)
      await enqueueIntegration(
        { type: 'connectReport', linkId: row.id },
        { attempts: 6, backoff: { type: 'exponential', delay: 5000 } },
      );
    return 'refused';
  }

  await announce(result);
  return 'sent';
}

/** HubSpot (and Zendesk) can send our own copies back to us before we have stored their id. */
async function assertNotOurOwn(connectionId: string, conversationId: string, text: string) {
  const [pending] = await getDb()
    .select({ id: connectMessages.id })
    .from(connectMessages)
    .innerJoin(messages, eq(messages.id, connectMessages.messageId))
    .where(
      and(
        eq(connectMessages.connectionId, connectionId),
        eq(connectMessages.conversationId, conversationId),
        eq(connectMessages.direction, 'out'),
        isNull(connectMessages.externalId),
        isNull(connectMessages.error),
        eq(messages.direction, 'outbound'),
        eq(sql`coalesce(${messages.body}, '')`, text),
        gte(connectMessages.updatedAt, new Date(Date.now() - 60_000)),
      ),
    )
    .limit(1);
  if (pending) throw new Error('A copy with the same text is still being written; will retry.');
}

async function linkedConversation(
  connectionId: string,
  m: ExternalMessage,
): Promise<Conversation | null> {
  const keys = [
    m.conversationId ? eq(connectThreads.conversationId, m.conversationId) : undefined,
    m.externalThreadId ? eq(connectThreads.externalThreadId, m.externalThreadId) : undefined,
    m.externalContactId ? eq(connectThreads.externalContactId, m.externalContactId) : undefined,
  ].filter((k) => k !== undefined);
  if (!keys.length) return null;
  const [row] = await getDb()
    .select({ conversation: conversations })
    .from(connectThreads)
    .innerJoin(conversations, eq(conversations.id, connectThreads.conversationId))
    .where(and(eq(connectThreads.connectionId, connectionId), or(...keys)))
    .orderBy(desc(conversations.lastMessageAt))
    .limit(1);
  if (!row) return null;
  // The contact's number may have changed there since: the address wins.
  if (m.address && row.conversation.contactId) {
    const mine = await getDb()
      .select({ value: contactIdentities.value })
      .from(contactIdentities)
      .where(eq(contactIdentities.contactId, row.conversation.contactId));
    const key = matchKey(m.address);
    if (!mine.some((i) => matchKey(i.value) === key)) return null;
  }
  return row.conversation;
}

const matchKey = (address: string) => {
  const n = normalizeAddress(address);
  return n.kind === 'phone' ? phoneMatchKey(n.value) : n.value.toLowerCase();
};

async function collectFiles(connection: ConnectConnection, m: ExternalMessage) {
  const adapter = ADAPTERS[connection.provider];
  const links =
    m.attachments.length && adapter.resolveAttachments
      ? await adapter.resolveAttachments(apiFor(connection), m)
      : m.attachments;
  // Without storage there is nowhere to keep a file until the Mac sends it.
  if (!isStorageEnabled())
    return { text: [m.text, ...links.map((l) => l.url)].filter(Boolean).join('\n'), files: [] };
  const files: File[] = [];
  for (const l of links.slice(0, 10)) {
    try {
      const { bytes, type } = await downloadFile(l.url);
      const format = sniffFormat(bytes);
      const fromUrl = decodeURIComponent(new URL(l.url).pathname.split('/').pop() ?? '');
      files.push({
        bytes,
        mimeType: l.mimeType || type || format.mime,
        fileName: (l.fileName || fromUrl || `attachment.${format.ext}`).slice(-120),
      });
    } catch (err) {
      throw new Refused(`Not sent: ${(err as Error).message}`);
    }
  }
  return { text: m.text, files };
}

interface Queued {
  conversation: Conversation;
  created: boolean;
  newContact: boolean;
  channelId: string;
  messageIds: string[];
}

async function queue(
  connection: ConnectConnection,
  inboxId: string,
  m: ExternalMessage,
  linked: Conversation | null,
  text: string,
  files: File[],
): Promise<Queued | { refusal: string } | 'duplicate'> {
  // Stored before the transaction: no network or disk work while holding locks.
  const stored = await Promise.all(
    files.map(async (f) => {
      const key = `attachments/connect/${connection.id}/${newTempGuid()}`;
      await putObject(key, f.bytes, f.mimeType);
      return { ...f, key };
    }),
  );

  return getDb().transaction(async (tx) => {
    // One at a time per inbox, or two workers would both take the last slot
    // of a limit, or open two conversations with the same new person.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`connect:${inboxId}`}))`);
    const [dup] = await tx
      .select({ id: connectMessages.id })
      .from(connectMessages)
      .where(
        and(
          eq(connectMessages.connectionId, connection.id),
          eq(connectMessages.externalId, m.externalId),
        ),
      );
    if (dup) return 'duplicate' as const;

    const target = linked ?? (m.address ? await findPerson(tx, inboxId, m.address) : null);
    const conversation = target && 'id' in target ? target : null;
    const contactId = conversation?.contactId ?? target?.contactId ?? null;

    if (contactId) {
      const person = await tx.query.contacts.findFirst({ where: eq(contacts.id, contactId) });
      if (person?.optedOutAt)
        return { refusal: 'Not sent: this person replied STOP. They can text START to resume.' };
    }
    const channelId = conversation?.connectionId ?? (await primaryChannel(tx, inboxId))?.id ?? null;
    if (!channelId) return { refusal: 'Not sent: the Comms inbox has no connected Mac.' };

    const { refusal, opener } = await refusalFor(tx, {
      inboxId,
      settings: connection.settings as ConnectSettings,
      conversation,
    });
    if (refusal) return { refusal };

    let conv = conversation;
    if (!conv) {
      if (!m.address) return { refusal: 'Not sent: the contact has no phone number.' };
      const opened = await openConversation(tx, inboxId, m.address, contactId, text);
      if ('refusal' in opened) return opened;
      conv = opened;
    }

    // One bubble per file, as Messages does it. A lone file keeps its caption.
    const parts: { body: string | null; file?: (typeof stored)[number] }[] =
      stored.length === 1 && conversation
        ? [{ body: text || null, file: stored[0] }]
        : [...(text ? [{ body: text }] : []), ...stored.map((file) => ({ body: null, file }))];
    const now = Date.now();
    const ids: string[] = [];
    for (const [i, part] of parts.entries()) {
      const [row] = await tx
        .insert(messages)
        .values({
          conversationId: conv.id,
          direction: 'outbound',
          authorType: 'agent',
          body: part.body,
          status: 'queued',
          tempGuid: newTempGuid(),
          createdAt: new Date(now + i),
          metadata: {
            connect: {
              connectionId: connection.id,
              provider: PROVIDER_NAME[connection.provider],
              externalId: m.externalId,
            },
          },
        })
        .returning({ id: messages.id });
      ids.push(row!.id);
      if (part.file)
        await tx.insert(attachments).values({
          messageId: row!.id,
          fileName: part.file.fileName,
          mimeType: part.file.mimeType,
          sizeBytes: part.file.bytes.byteLength,
          storageKey: part.file.key,
          playableStorageKey: sniffFormat(part.file.bytes).playable ? part.file.key : null,
          playableMimeType: sniffFormat(part.file.bytes).playable ? part.file.mimeType : null,
          status: 'stored',
        });
    }
    await tx.insert(connectMessages).values({
      connectionId: connection.id,
      conversationId: conv.id,
      messageId: ids[0]!,
      direction: 'in',
      externalId: m.externalId,
      opener,
    });
    if (m.externalContactId || m.externalThreadId) {
      const link = {
        externalContactId: m.externalContactId ?? null,
        externalThreadId: m.externalThreadId ?? null,
      };
      await tx
        .insert(connectThreads)
        .values({ connectionId: connection.id, conversationId: conv.id, ...link })
        .onConflictDoUpdate({
          target: [connectThreads.connectionId, connectThreads.conversationId],
          set: {
            externalContactId: sql`coalesce(excluded.external_contact_id, ${connectThreads.externalContactId})`,
            externalThreadId: sql`coalesce(excluded.external_thread_id, ${connectThreads.externalThreadId})`,
          },
        });
    }
    await tx
      .update(conversations)
      .set({
        lastMessageAt: new Date(now),
        lastMessagePreview: text ? text.slice(0, 280) : '📎 Attachment',
        unreadCount: 0,
        firstResponseAt: conv.firstResponseAt ?? new Date(now),
        nextResponseDueAt: null,
        slaBreachedAt: null,
      })
      .where(eq(conversations.id, conv.id));
    return {
      conversation: conv,
      created: !conversation,
      newContact: !contactId,
      channelId,
      messageIds: ids,
    };
  });
}

async function primaryChannel(tx: Pick<Tx, 'query'>, inboxId: string) {
  return tx.query.channelConnections.findFirst({
    where: eq(channelConnections.inboxId, inboxId),
    orderBy: (c, { asc }) => [asc(c.priority), asc(c.createdAt)],
  });
}

/** Their one-to-one conversation in this inbox, or at least the contact. */
async function findPerson(
  tx: Tx,
  inboxId: string,
  address: string,
): Promise<Conversation | { contactId: string } | null> {
  const n = normalizeAddress(address);
  const key = n.kind === 'phone' ? phoneMatchKey(n.value) : null;
  const people = await tx
    .select({ contactId: contactIdentities.contactId })
    .from(contactIdentities)
    .where(
      and(
        eq(contactIdentities.kind, n.kind),
        key
          ? sql`right(regexp_replace(${contactIdentities.value}, '\\D', '', 'g'), 10) = ${key}`
          : eq(contactIdentities.value, n.value),
      ),
    )
    // An exact match first: two countries can share the last ten digits.
    .orderBy(sql`${contactIdentities.value} = ${n.value} desc`)
    .limit(5);
  for (const p of people) {
    const conv = await tx.query.conversations.findFirst({
      where: and(
        eq(conversations.contactId, p.contactId),
        eq(conversations.inboxId, inboxId),
        eq(conversations.isGroup, false),
      ),
      orderBy: [desc(conversations.lastMessageAt)],
    });
    if (conv) return conv;
  }
  return people[0] ?? null;
}

async function openConversation(
  tx: Tx,
  inboxId: string,
  address: string,
  knownContact: string | null,
  text: string,
): Promise<Conversation | { refusal: string }> {
  const n = normalizeAddress(address);
  if (n.kind === 'phone' && !/^\+[1-9]\d{7,14}$/.test(n.raw.replace(/[\s().-]/g, '')))
    return { refusal: 'Not sent: the phone number needs its country code, like +1 555 123 4567.' };
  if (n.kind === 'handle') return { refusal: 'Not sent: that is not a phone number or email.' };
  if (!text) return { refusal: 'Not sent: the first message to someone new needs some text.' };
  const channel = await primaryChannel(tx, inboxId);
  if (channel?.provider !== 'bluebubbles')
    return { refusal: 'Not sent: this inbox can only answer people who wrote first.' };

  let contactId = knownContact;
  if (!contactId) {
    const [c] = await tx
      .insert(contacts)
      .values({ displayName: n.raw })
      .returning({ id: contacts.id });
    contactId = c!.id;
    await tx
      .insert(contactIdentities)
      .values({ contactId, kind: n.kind, value: n.value, rawValue: n.raw })
      .onConflictDoNothing();
  }
  const [conv] = await tx
    .insert(conversations)
    .values({
      inboxId,
      contactId,
      // A placeholder until the Mac opens the chat and tells us its real id.
      providerChatGuid: `iMessage;-;${n.value}`,
      isGroup: false,
      kind: 'person',
      metadata: { newChat: { address: n.value } },
    })
    .onConflictDoNothing()
    .returning();
  if (conv) return conv;
  // The chat exists but its contact was never linked, or was merged away.
  const existing = await tx.query.conversations.findFirst({
    where: and(
      eq(conversations.inboxId, inboxId),
      eq(conversations.providerChatGuid, `iMessage;-;${n.value}`),
    ),
  });
  return existing!;
}

/** A crash between saving and queueing would strand the message; the redelivered event rescues it. */
async function requeue(conversationId: string | null, externalId: string): Promise<void> {
  if (!conversationId) return;
  const conv = await getDb().query.conversations.findFirst({
    where: eq(conversations.id, conversationId),
  });
  const waiting = await getDb().query.messages.findMany({
    where: and(
      eq(messages.conversationId, conversationId),
      eq(messages.status, 'queued'),
      sql`${messages.metadata} -> 'connect' ->> 'externalId' = ${externalId}`,
    ),
  });
  const channel = conv?.connectionId
    ? { id: conv.connectionId }
    : conv && (await primaryChannel(getDb(), conv.inboxId));
  if (!channel) return;
  for (const m of waiting)
    await enqueueOutbound(
      { messageId: m.id, conversationId, connectionId: channel.id },
      { jobId: m.id }, // already queued: BullMQ drops this one
    );
}

/** Tell browsers, and hand the messages to the same queue a teammate's reply uses. */
async function announce(q: Queued): Promise<void> {
  const { id: conversationId, inboxId } = q.conversation;
  for (const [i, messageId] of q.messageIds.entries())
    await enqueueOutbound(
      { messageId, conversationId, connectionId: q.channelId },
      { jobId: messageId, delay: i * 1500 },
    );
  if (q.created) await publishEvent({ type: 'conversation.created', conversationId, inboxId });
  if (q.newContact && q.conversation.contactId)
    await signalContactChange(q.conversation.contactId, 'created');
  for (const messageId of q.messageIds)
    await publishEvent({ type: 'message.created', conversationId, inboxId, messageId });
  await publishEvent({ type: 'conversation.updated', conversationId, inboxId });
}
