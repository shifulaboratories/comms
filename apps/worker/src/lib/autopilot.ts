import { getDb, eq, and, desc, gt, ne, sql } from '@comms/db';
import { appSettings, contacts, conversations, messages } from '@comms/db';
import { enqueueOutbound, newTempGuid, publishEvent, logger } from '@comms/core';
import {
  AUTOPILOT_SETTING_KEY,
  autopilotBlockedReason,
  chooseAutopilotAction,
  decideAutopilot,
  normalizeAutopilotConfig,
  type AutopilotAction,
  type AutopilotConfig,
  type AutopilotMode,
  type ContextInput,
  type TranscriptMessage,
} from '@comms/ai';
import { appContextForContact } from '@comms/plugins';
import { getBusinessHours, isWithinBusinessHours } from './automations.js';

const log = logger.child({ module: 'autopilot' });

/** What an autopilot message carries in `messages.metadata.autopilot`. */
export interface AutopilotMessageMeta {
  topicId: string;
  topicName: string;
  mode: AutopilotMode;
  reason: string;
}

export async function loadAutopilotConfig(): Promise<AutopilotConfig> {
  const row = await getDb().query.appSettings.findFirst({
    where: eq(appSettings.key, AUTOPILOT_SETTING_KEY),
  });
  return normalizeAutopilotConfig(row?.value);
}

/** Autopilot messages written in this thread in the last 24 hours, sent or scheduled. */
async function countRecentReplies(conversationId: string): Promise<number> {
  const [row] = await getDb()
    .select({ n: sql<number>`count(*)` })
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, conversationId),
        sql`${messages.metadata}->'autopilot' is not null`,
        sql`${messages.createdAt} > now() - interval '24 hours'`,
      ),
    );
  return Number(row?.n ?? 0);
}

export type AutopilotOutcome =
  | { kind: 'off' }
  | { kind: 'skipped'; reason: string }
  | { kind: 'draft'; reply: string; topicName: string; reason: string }
  | { kind: 'queued'; messageId: string; mode: 'delay' | 'immediate' };

/**
 * Decide and act for one conversation. Called from the AI precompute job, so
 * it runs once per settled burst of inbound messages and reuses the
 * transcript that job already loaded.
 *
 * Returns what happened so the caller knows whether a generic draft is still
 * worth writing.
 */
export async function runAutopilot(input: {
  conversationId: string;
  transcript: TranscriptMessage[];
  contactName: string | null;
  context: ContextInput;
}): Promise<AutopilotOutcome> {
  const config = await loadAutopilotConfig();
  if (!config.enabled) return { kind: 'off' };

  const db = getDb();
  const conv = await db.query.conversations.findFirst({
    where: eq(conversations.id, input.conversationId),
  });
  if (!conv) return { kind: 'off' };

  const [latest] = await db
    .select({ direction: messages.direction })
    .from(messages)
    .where(and(eq(messages.conversationId, conv.id), ne(messages.authorType, 'system')))
    .orderBy(desc(messages.createdAt))
    .limit(1);

  let optedOut = false;
  if (conv.contactId) {
    const contact = await db.query.contacts.findFirst({
      where: eq(contacts.id, conv.contactId),
      columns: { optedOutAt: true },
    });
    optedOut = Boolean(contact?.optedOutAt);
  }

  const blocked = autopilotBlockedReason(config, {
    isGroup: conv.isGroup,
    kind: conv.kind,
    status: conv.status,
    muted: Boolean(conv.mutedAt),
    assigned: Boolean(conv.assigneeId),
    optedOut,
    lastDirection: latest?.direction ?? null,
    repliesLastDay: await countRecentReplies(conv.id),
    insideBusinessHours: isWithinBusinessHours(await getBusinessHours()),
  });
  if (blocked) return { kind: 'skipped', reason: blocked };

  let action: AutopilotAction;
  try {
    // Order status, plan, deal stage… from whatever apps the team installed.
    // Empty when none are, and never allowed to block an answer.
    const appContext = conv.contactId
      ? await appContextForContact(conv.contactId).catch(() => '')
      : '';
    const decision = await decideAutopilot({
      config,
      appContext,
      contactName: input.contactName,
      messages: input.transcript,
      context: input.context,
    });
    action = chooseAutopilotAction(config, decision);
  } catch (err) {
    log.warn({ conversationId: conv.id, err: (err as Error).message }, 'autopilot decision failed');
    return { kind: 'skipped', reason: 'The AI call failed.' };
  }

  if (action.kind === 'none') {
    log.info({ conversationId: conv.id, reason: action.reason }, 'autopilot held back');
    return { kind: 'skipped', reason: action.reason };
  }
  if (action.kind === 'draft') {
    return {
      kind: 'draft',
      reply: action.reply,
      topicName: action.topic.name,
      reason: action.reason,
    };
  }

  const connection = await db.query.channelConnections.findFirst({
    // The Mac this conversation lives on, else any in the inbox; the outbound
    // processor still routes around one that is offline.
    where: (c, { eq: e }) =>
      conv.connectionId ? e(c.id, conv.connectionId) : e(c.inboxId, conv.inboxId),
  });
  if (!connection) {
    // Nowhere to send it — leave it for a person rather than lose it.
    return {
      kind: 'draft',
      reply: action.reply,
      topicName: action.topic.name,
      reason: action.reason,
    };
  }

  const scheduledFor = action.kind === 'schedule' ? new Date(Date.now() + action.delayMs) : null;
  const meta: AutopilotMessageMeta = {
    topicId: action.topic.id,
    topicName: action.topic.name,
    mode: action.kind === 'schedule' ? 'delay' : 'immediate',
    reason: action.reason,
  };

  const [msg] = await db
    .insert(messages)
    .values({
      conversationId: conv.id,
      direction: 'outbound',
      // An agent message with no author: it renders as a normal reply bubble,
      // labelled "Autopilot" by the metadata below.
      authorType: 'agent',
      authorUserId: null,
      body: action.reply,
      status: 'queued',
      tempGuid: newTempGuid(),
      scheduledFor,
      metadata: { autopilot: meta },
    })
    .returning();
  if (!msg) return { kind: 'skipped', reason: 'Could not save the reply.' };

  await db
    .update(conversations)
    .set({
      lastMessageAt: new Date(),
      lastMessagePreview: action.reply.slice(0, 280),
      // A scheduled answer can still be cancelled, so it only stops the SLA
      // clock once it actually goes out (see `onAutopilotSent`).
      ...(action.kind === 'send'
        ? {
            firstResponseAt: conv.firstResponseAt ?? new Date(),
            nextResponseDueAt: null,
            slaBreachedAt: null,
          }
        : {}),
    })
    .where(eq(conversations.id, conv.id));

  await enqueueOutbound(
    { messageId: msg.id, conversationId: conv.id, connectionId: connection.id },
    { jobId: msg.id, delay: scheduledFor ? Math.max(scheduledFor.getTime() - Date.now(), 0) : 0 },
  );

  await publishEvent({
    type: 'message.created',
    conversationId: conv.id,
    inboxId: conv.inboxId,
    messageId: msg.id,
  });
  log.info(
    { conversationId: conv.id, topic: action.topic.name, mode: meta.mode },
    'autopilot reply queued',
  );
  return { kind: 'queued', messageId: msg.id, mode: meta.mode === 'delay' ? 'delay' : 'immediate' };
}

/**
 * Last look before an autopilot message leaves: is it still the right thing
 * to send? Returns a reason to hold it back, or null to send.
 *
 * A scheduled answer was written for the thread as it stood minutes ago. If a
 * teammate has replied since, they have taken it; if the customer has written
 * again, the answer may no longer fit; if someone switched autopilot off in
 * the meantime, nothing automatic should go out.
 */
export async function autopilotHoldReason(msg: {
  id: string;
  conversationId: string;
  createdAt: Date;
  metadata: Record<string, unknown> | null;
}): Promise<string | null> {
  if (!msg.metadata || !('autopilot' in msg.metadata)) return null;

  const config = await loadAutopilotConfig();
  if (!config.enabled) return 'autopilot was switched off';

  const newer = await getDb().query.messages.findFirst({
    where: and(
      eq(messages.conversationId, msg.conversationId),
      gt(messages.createdAt, msg.createdAt),
      ne(messages.id, msg.id),
      ne(messages.authorType, 'system'),
      eq(messages.isPrivateNote, false),
      sql`${messages.reactionType} is null`,
    ),
    columns: { direction: true },
  });
  if (newer?.direction === 'inbound') return 'the customer wrote again before it was sent';
  if (newer) return 'a teammate replied first';
  return null;
}

/**
 * Withdraw an autopilot message that should not go out, and leave a line in
 * the timeline so the team can see what almost happened.
 */
export async function withdrawAutopilotMessage(
  msg: { id: string; conversationId: string; body: string | null },
  reason: string,
): Promise<void> {
  const db = getDb();
  await db.delete(messages).where(eq(messages.id, msg.id));

  const conv = await db.query.conversations.findFirst({
    where: eq(conversations.id, msg.conversationId),
    columns: { id: true, inboxId: true },
  });
  if (!conv) return;

  await db.insert(messages).values({
    conversationId: conv.id,
    direction: 'outbound',
    authorType: 'system',
    body: `Autopilot held back its reply: ${reason}`,
    status: 'sent',
    sentAt: new Date(),
  });

  const latest = await db.query.messages.findFirst({
    where: and(eq(messages.conversationId, conv.id), ne(messages.authorType, 'system')),
    orderBy: [desc(messages.createdAt)],
  });
  await db
    .update(conversations)
    .set({
      lastMessageAt: latest?.sentAt ?? latest?.createdAt ?? null,
      lastMessagePreview: latest?.body?.slice(0, 280) ?? '',
    })
    .where(eq(conversations.id, conv.id));

  await publishEvent({
    type: 'conversation.updated',
    conversationId: conv.id,
    inboxId: conv.inboxId,
  });
  log.info({ conversationId: conv.id, reason }, 'autopilot reply withdrawn');
}

/** A scheduled autopilot answer went out: it now counts as the response. */
export async function onAutopilotSent(conversationId: string): Promise<void> {
  await getDb()
    .update(conversations)
    .set({
      firstResponseAt: sql`coalesce(${conversations.firstResponseAt}, now())`,
      nextResponseDueAt: null,
      slaBreachedAt: null,
    })
    .where(eq(conversations.id, conversationId));
}
