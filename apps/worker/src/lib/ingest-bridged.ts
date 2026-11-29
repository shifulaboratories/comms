import { getDb, eq, and } from '@comms/db';
import {
  conversations,
  messages,
  attachments,
  channelConnections,
  conversationParticipants,
} from '@comms/db';
import {
  type MatrixRoomBatch,
  type NormalizedEvent,
  normalizeEvent,
  ghostAddress,
  enabledNetworksOf,
  enqueueAttachment,
  publishEvent,
  logger,
} from '@comms/core';
import { resolveContact } from './participants.js';
import { ensureConversation, finishIngest } from './ingest.js';

const log = logger.child({ module: 'ingest-bridged' });

type Connection = typeof channelConnections.$inferSelect;
type Conversation = typeof conversations.$inferSelect;

const ENCRYPTED_HINT =
  'Some bridged chats are end-to-end encrypted, which Comms can’t read yet. Turn encryption off in the bridge config (encryption.default: false) or use a self-hosted bridge — see docs/channels.md.';

/**
 * Ingest one room's events from a Matrix bridge (WhatsApp, Signal, …).
 *
 * The rules mirror the iMessage path: our own sends are reconciled by
 * transaction id (Matrix's tempGuid), anything we didn't send from Comms is
 * "external", and everything after the row exists goes through the same
 * `finishIngest` as iMessage, so SLAs, automations, AI and assignment behave
 * identically on every network.
 */
export async function ingestMatrixBatch(connectionId: string, batch: MatrixRoomBatch) {
  const db = getDb();
  const conn = await db.query.channelConnections.findFirst({
    where: eq(channelConnections.id, connectionId),
  });
  if (!conn) return;
  const network = batch.meta.network;
  // Re-checked here as well as in the sync loop: a network switched off while
  // a batch was queued must not slip through.
  if (!network || !enabledNetworksOf(conn.settings).includes(network)) return;
  const ownUserId = conn.capabilities?.userId;
  if (!ownUserId) return;

  for (const ev of batch.events) {
    const n = normalizeEvent(ev, { ownUserId, bridgebot: batch.meta.bridgebot });
    if (!n) continue;
    try {
      await ingestOne(conn, batch, n, ownUserId);
    } catch (err) {
      log.warn(
        { err: (err as Error).message, roomId: batch.roomId, eventId: ev.event_id },
        'failed to ingest bridged event',
      );
      throw err;
    }
  }
}

async function findConversation(inboxId: string, roomId: string): Promise<Conversation | null> {
  return (
    (await getDb().query.conversations.findFirst({
      where: and(eq(conversations.inboxId, inboxId), eq(conversations.providerChatGuid, roomId)),
    })) ?? null
  );
}

async function ingestOne(
  conn: Connection,
  batch: MatrixRoomBatch,
  n: NormalizedEvent,
  ownUserId: string,
): Promise<void> {
  const db = getDb();
  const { meta, roomId } = batch;

  switch (n.kind) {
    case 'encrypted': {
      if (conn.lastError !== ENCRYPTED_HINT) {
        await db
          .update(channelConnections)
          .set({ lastError: ENCRYPTED_HINT })
          .where(eq(channelConnections.id, conn.id));
      }
      return;
    }

    case 'edit': {
      const target = await db.query.messages.findFirst({
        where: eq(messages.providerMessageGuid, n.targetId),
      });
      if (!target) return;
      await db
        .update(messages)
        .set({ body: n.text, isEdited: true, editedAt: n.editedAt })
        .where(eq(messages.id, target.id));
      await publishEvent({
        type: 'message.updated',
        conversationId: target.conversationId,
        inboxId: conn.inboxId,
        messageId: target.id,
      });
      return;
    }

    case 'redaction': {
      const target = await db.query.messages.findFirst({
        where: eq(messages.providerMessageGuid, n.targetId),
      });
      if (!target) return;
      if (target.reactionType) {
        // An un-react: drop the reaction row rather than showing a tombstone.
        await db.delete(messages).where(eq(messages.id, target.id));
      } else {
        await db
          .update(messages)
          .set({ isRetracted: true, retractedAt: new Date() })
          .where(eq(messages.id, target.id));
      }
      await publishEvent({
        type: 'conversation.updated',
        conversationId: target.conversationId,
        inboxId: conn.inboxId,
      });
      return;
    }

    case 'send_status': {
      if (n.ok) return;
      const target = await db.query.messages.findFirst({
        where: eq(messages.providerMessageGuid, n.targetId),
      });
      if (!target) return;
      await db
        .update(messages)
        .set({ status: 'failed', error: n.reason ?? 'The bridge could not deliver this message.' })
        .where(eq(messages.id, target.id));
      await publishEvent({
        type: 'message.updated',
        conversationId: target.conversationId,
        inboxId: conn.inboxId,
        messageId: target.id,
      });
      return;
    }

    case 'reaction':
    case 'message':
      break;
  }

  // Both reactions and messages need a deduped row in a conversation.
  const eventId = n.eventId;
  const dup = await db.query.messages.findFirst({
    where: eq(messages.providerMessageGuid, eventId),
    columns: { id: true },
  });
  if (dup) return;

  // Our own send coming back: reconcile the queued row instead of duplicating.
  if (n.kind === 'message' && n.fromMe && n.txnId) {
    const pending = await db.query.messages.findFirst({ where: eq(messages.tempGuid, n.txnId) });
    if (pending) {
      await db
        .update(messages)
        .set({ providerMessageGuid: eventId, status: 'sent', sentAt: n.sentAt, error: null })
        .where(eq(messages.id, pending.id));
      await publishEvent({
        type: 'message.updated',
        conversationId: pending.conversationId,
        inboxId: conn.inboxId,
        messageId: pending.id,
      });
      return;
    }
  }

  const network = meta.network ?? 'other';
  const fromBridge = n.kind === 'message' && n.fromBridge;
  const inbound = !n.fromMe && !fromBridge;

  // Who wrote this, and who the conversation is with.
  const author = inbound
    ? await resolveContact(ghostAddress(n.sender, meta.network), meta.members[n.sender] ?? null)
    : null;

  let conversationContactId: string | null = null;
  if (!meta.isGroup) {
    if (author) {
      conversationContactId = author.contactId;
    } else {
      const other = Object.keys(meta.members).find((u) => u !== ownUserId);
      if (other) {
        conversationContactId =
          (await resolveContact(ghostAddress(other, meta.network), meta.members[other] ?? null))
            ?.contactId ?? null;
      }
    }
  }

  const { conversation, created } = await ensureConversation(
    conn.inboxId,
    roomId,
    conversationContactId,
    { title: meta.isGroup ? meta.name : null, isGroup: meta.isGroup, channelType: network },
  );
  if (!conversation.contactId && conversationContactId) {
    await db
      .update(conversations)
      .set({ contactId: conversationContactId })
      .where(eq(conversations.id, conversation.id));
    conversation.contactId = conversationContactId;
  }
  if (author) {
    await db
      .insert(conversationParticipants)
      .values({ conversationId: conversation.id, contactIdentityId: author.identityId })
      .onConflictDoNothing()
      .catch(() => {});
  }

  if (n.kind === 'reaction') {
    const [row] = await db
      .insert(messages)
      .values({
        conversationId: conversation.id,
        providerMessageGuid: eventId,
        direction: inbound ? 'inbound' : 'outbound',
        authorType: inbound ? 'contact' : 'external',
        authorContactId: author?.contactId ?? null,
        associatedMessageGuid: n.targetId,
        reactionType: n.reaction,
        status: 'sent',
        sentAt: n.sentAt,
      })
      .returning({ id: messages.id });
    if (!row) return;
    await finishIngest({
      inboxId: conn.inboxId,
      connectionId: conn.id,
      conversation,
      created,
      messageId: row.id,
      isInbound: inbound,
      isReaction: true,
      text: null,
      preview: '',
      sentAt: n.sentAt,
      authorContactId: author?.contactId ?? null,
    });
    return;
  }

  // The bridge bot talking in a chat is a status note (e.g. "message failed
  // to bridge"), not a customer message — show it on the timeline only.
  if (fromBridge) {
    if (!n.text) return;
    await db.insert(messages).values({
      conversationId: conversation.id,
      providerMessageGuid: eventId,
      direction: 'inbound',
      authorType: 'system',
      body: n.text,
      status: 'sent',
      sentAt: n.sentAt,
    });
    await publishEvent({
      type: 'conversation.updated',
      conversationId: conversation.id,
      inboxId: conn.inboxId,
    });
    return;
  }

  const [msg] = await db
    .insert(messages)
    .values({
      conversationId: conversation.id,
      providerMessageGuid: eventId,
      direction: inbound ? 'inbound' : 'outbound',
      authorType: inbound ? 'contact' : 'external',
      authorContactId: author?.contactId ?? null,
      body: n.text,
      status: inbound ? 'delivered' : 'sent',
      replyToMessageGuid: n.replyTo,
      sentAt: n.sentAt,
    })
    .returning({ id: messages.id });
  if (!msg) return;

  if (n.attachment) {
    const a = n.attachment;
    const [att] = await db
      .insert(attachments)
      .values({
        messageId: msg.id,
        providerAttachmentGuid: a.mxc,
        fileName: a.fileName,
        mimeType: a.mimeType,
        isVoiceMemo: a.isVoice,
        sizeBytes: a.size,
        width: a.width,
        height: a.height,
        status: 'pending',
      })
      .returning({ id: attachments.id });
    if (att) {
      await enqueueAttachment({
        attachmentId: att.id,
        connectionId: conn.id,
        providerAttachmentGuid: a.mxc,
      });
    }
  }

  const preview =
    n.text?.slice(0, 280) ||
    (n.attachment ? (n.attachment.isVoice ? '🎤 Voice message' : '📎 Attachment') : '');

  await finishIngest({
    inboxId: conn.inboxId,
    connectionId: conn.id,
    conversation,
    created,
    messageId: msg.id,
    isInbound: inbound,
    isReaction: false,
    text: n.text,
    preview,
    sentAt: n.sentAt,
    authorContactId: author?.contactId ?? null,
  });
}
