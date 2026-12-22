import { DelayedError, type Job } from 'bullmq';
import {
  type OutboundJob,
  type BBMessage,
  type BBSendMethod,
  BlueBubblesError,
  getObjectBytes,
  publishEvent,
  awaitSendSlot,
  takeSendQuota,
  diagnoseConnectionError,
  type ConnectionProblem,
  loadConfig,
  logger,
  MatrixError,
  describeMatrixError,
  msgtypeForMime,
  sameNumber,
  advanceStatus,
  isEchoOfSend,
} from '@comms/core';
import { getDb, eq, and, getRuntimeOverrides } from '@comms/db';
import { messages, conversations, contacts, channelConnections } from '@comms/db';
import { clientFor, routeConversation } from '../lib/connection.js';
import { adoptChat, newChatAddress, openerPending } from '../lib/new-chat.js';
import { withChatLock } from '../lib/lock.js';
import { appReminderHoldReason } from '@comms/plugins';
import { campaignSendAllowed } from '../lib/campaigns.js';
import { connectionProvider, loadMatrixConnection } from '../lib/matrix.js';
import {
  autopilotHoldReason,
  onAutopilotSent,
  withdrawAutopilotMessage,
} from '../lib/autopilot.js';

const log = logger.child({ module: 'outbound' });

/**
 * Failures that mean "the Mac isn't reachable right now" rather than "this
 * message can't be sent". A laptop that sleeps or hops wifi produces these
 * constantly, and the reply must survive until it wakes up.
 */
const TRANSIENT_PROBLEMS = new Set<ConnectionProblem>([
  'unreachable',
  'timeout',
  'dns',
  'refused',
  'server-error',
  'tls',
]);

/** How long to keep trying before admitting defeat. */
const MAX_RETRY_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * When this message was first due. A message scheduled days ahead spends those
 * days in the queue, and that wait must not count against its retry window.
 */
function dueSince(job: Job<OutboundJob>, msg: { scheduledFor: Date | null }): number {
  return Math.max(job.timestamp ?? Date.now(), msg.scheduledFor?.getTime() ?? 0);
}

/**
 * Back off as the outage lengthens: responsive to a brief blip, gentle on a
 * Mac that's been shut for the night. Derived from elapsed time rather than an
 * attempt counter, because parking a job doesn't increment BullMQ's.
 */
function retryDelayFor(elapsedMs: number): number {
  if (elapsedMs < 5 * 60_000) return 30_000;
  if (elapsedMs < 30 * 60_000) return 2 * 60_000;
  if (elapsedMs < 2 * 60 * 60_000) return 5 * 60_000;
  return 15 * 60_000;
}

export async function processOutbound(job: Job<OutboundJob>, token?: string): Promise<void> {
  const { messageId, connectionId } = job.data;
  const db = getDb();
  const cfg = loadConfig();

  const msg = await db.query.messages.findFirst({
    where: eq(messages.id, messageId),
    with: { attachments: true },
  });
  if (!msg) {
    log.warn({ messageId }, 'outbound message not found; dropping');
    return;
  }
  // Idempotency: only send queued/failed messages, and never internal notes.
  if (msg.isPrivateNote || (msg.status !== 'queued' && msg.status !== 'failed')) return;

  const conv = await db.query.conversations.findFirst({
    where: eq(conversations.id, msg.conversationId),
  });
  if (!conv) throw new Error(`conversation ${msg.conversationId} missing for outbound message`);

  // Autopilot answers get a last look: dropped if a person or the customer
  // has written since, or autopilot was switched off. Not on retries of a
  // message that was already attempted.
  const isAutopilot = Boolean(msg.metadata && 'autopilot' in msg.metadata);
  if (isAutopilot && msg.status === 'queued' && !msg.error) {
    const hold = await autopilotHoldReason(msg);
    if (hold) return withdrawAutopilotMessage(msg, hold);
  }

  // TCPA guard: a contact who replied STOP is never messaged again until they
  // reply START. Enforced here (not only in the UI) so no code path bypasses it.
  if (conv.contactId) {
    const contact = await db.query.contacts.findFirst({
      where: eq(contacts.id, conv.contactId),
      columns: { optedOutAt: true },
    });
    if (contact?.optedOutAt) {
      await db
        .update(messages)
        .set({ status: 'failed', error: 'Contact has opted out (replied STOP). Send blocked.' })
        .where(eq(messages.id, msg.id));
      await publishEvent({
        type: 'message.updated',
        conversationId: conv.id,
        inboxId: conv.inboxId,
        messageId: msg.id,
      });
      log.warn({ messageId: msg.id }, 'send blocked: contact opted out');
      return;
    }
  }

  // A campaign message only goes to someone still subscribed when it leaves —
  // an unsubscribe that landed after the campaign was queued wins.
  if (!(await campaignSendAllowed(msg.metadata, conv.contactId))) {
    await db
      .update(messages)
      .set({ status: 'failed', error: 'Unsubscribed from campaigns before this was sent.' })
      .where(eq(messages.id, msg.id));
    await publishEvent({
      type: 'message.updated',
      conversationId: conv.id,
      inboxId: conv.inboxId,
      messageId: msg.id,
    });
    return;
  }

  // A booking reminder that is no longer true, or whose app was switched off.
  const stale = await appReminderHoldReason(msg.metadata);
  if (stale) {
    await failMessage(msg.id, conv, `Reminder not sent: ${stale}.`);
    return;
  }

  // Bridged networks (WhatsApp, Signal, …) send through Matrix instead.
  if ((await connectionProvider(connectionId)) === 'matrix') {
    await sendViaMatrix(job, token, msg, conv);
    if (isAutopilot) await onAutopilotSent(conv.id).catch(() => {});
    return;
  }

  // Which Mac(s) to try. A single-Mac inbox gets exactly one candidate (the
  // job's own connection behaves as it always has). With backups, a Mac that's
  // offline is skipped instead of holding the reply hostage.
  const route = await routeConversation({
    inboxId: conv.inboxId,
    connectionId: conv.connectionId ?? connectionId,
    isGroup: conv.isGroup,
  });
  const home = route.home;
  if (!home) {
    await failMessage(
      msg.id,
      conv,
      'This inbox has no iMessage connection. Reconnect a Mac first.',
    );
    return;
  }

  // The chat doesn't exist until its first text is out; a photo that goes with
  // that text waits for it.
  const unopened = newChatAddress(conv);
  if (unopened && !msg.body?.trim()) {
    if (!(await openerPending(conv.id))) {
      await failMessage(msg.id, conv, 'Not sent: the first message to this person failed.');
      return;
    }
    await job.moveToDelayed(Date.now() + 5000, token);
    throw new DelayedError();
  }

  // The last attempt timed out, so the Mac may have sent it after all. Ask
  // before sending again: a customer texted twice is worse than a short wait.
  const uncertain = uncertainSend(msg);
  if (uncertain) {
    const via = route.candidates.find((c) => c.id === uncertain.via) ?? home;
    const verdict = await checkUncertainSend(msg, conv, via, uncertain.at);
    if (verdict === 'sent') return;
    if (verdict === 'unknown') {
      const elapsed = Date.now() - dueSince(job, msg);
      if (elapsed < MAX_RETRY_WINDOW_MS) {
        await job.moveToDelayed(Date.now() + retryDelayFor(elapsed), token);
        throw new DelayedError();
      }
      await failMessage(
        msg.id,
        conv,
        'The Mac never confirmed whether this was sent. Check the conversation on the Mac before retrying.',
      );
      return;
    }
    // 'not-sent': safe to try again, as normal.
  }

  const overrides = await getRuntimeOverrides();
  // Mutated inside the lock below; an object so the compiler doesn't narrow
  // the fields to their initial null.
  const result: {
    lastTransient: { problem: string; message: string; hint: string } | null;
    quotaRetryInMs: number | null;
    sent: boolean;
  } = { lastTransient: null, quotaRetryInMs: null, sent: false };
  const attemptStartedAt = Date.now();

  await withChatLock(conv.id, async () => {
    if (newChatAddress(conv)) {
      // An earlier message may have opened the chat while this one waited.
      const now = await db.query.conversations.findFirst({ where: eq(conversations.id, conv.id) });
      if (now) Object.assign(conv, now);
    }
    for (const connection of route.candidates) {
      // Apple-ID protection: hard hourly/daily ceilings per connection. A Mac
      // over its cap is skipped; if every Mac is, the job parks until the
      // soonest window rolls over — delayed, never dropped.
      const quota = await takeSendQuota(
        connection.id,
        overrides.sendHourlyCap ?? cfg.SEND_HOURLY_CAP,
        overrides.sendDailyCap ?? cfg.SEND_DAILY_CAP,
      );
      if (!quota.allowed) {
        log.warn(
          { messageId: msg.id, connectionId: connection.id, scope: quota.scope },
          'send quota exhausted on this connection',
        );
        result.quotaRetryInMs = Math.min(result.quotaRetryInMs ?? Infinity, quota.retryInMs);
        continue;
      }

      const outcome = await attemptSend(
        msg,
        conv,
        connection,
        overrides.sendMinIntervalMs ?? cfg.SEND_MIN_INTERVAL_MS,
      );
      if (outcome.ok) {
        await recordRoute(msg.id, conv, connection, home, outcome.providerGuid);
        result.sent = true;
        return;
      }
      if (!outcome.transient) {
        await failMessage(msg.id, conv, `${outcome.diagnosis.message} ${outcome.diagnosis.hint}`);
        log.error({ messageId: msg.id, err: outcome.error.message }, 'outbound send failed');
        throw outcome.error; // let BullMQ record the failure
      }
      result.lastTransient = outcome.diagnosis;
      if (outcome.diagnosis.problem === 'timeout') {
        // The request reached the Mac and never came back: it may have sent.
        // Trying a backup Mac now would text the customer a second time, so
        // remember the attempt and verify before any retry.
        await markSendUncertain(msg.id, connection.id, attemptStartedAt);
        log.warn(
          { messageId: msg.id, connectionId: connection.id },
          'send timed out; will confirm with the Mac before retrying',
        );
        return;
      }
      if (route.candidates.length > 1) {
        log.warn(
          { messageId: msg.id, connectionId: connection.id, problem: outcome.diagnosis.problem },
          'connection unreachable; trying the next one',
        );
      }
    }
  });

  if (result.sent) {
    if (isAutopilot) await onAutopilotSent(conv.id).catch(() => {});
    return;
  }
  const { lastTransient, quotaRetryInMs } = result;
  if (lastTransient === null && quotaRetryInMs !== null) {
    log.warn(
      { messageId: msg.id, retryInMs: quotaRetryInMs },
      'send quota exhausted; delaying job',
    );
    await job.moveToDelayed(Date.now() + quotaRetryInMs, token);
    throw new DelayedError();
  }
  if (lastTransient === null) return; // nothing to try (no candidates)

  // Every Mac we could try was unreachable. A laptop running BlueBubbles
  // sleeps, changes wifi, and rotates its tunnel URL. Those are temporary
  // conditions, not send failures — the message must survive them. Park it
  // and keep trying rather than burning five retries in the first minute.
  const diagnosis = lastTransient;
  const elapsed = Date.now() - dueSince(job, msg);
  if (elapsed < MAX_RETRY_WINDOW_MS) {
    // Only while still 'sending': the Mac's echo may have confirmed the send
    // in the meantime, and parking it again would send it twice.
    await db
      .update(messages)
      .set({ status: 'queued', error: `Waiting to send — ${diagnosis.message}` })
      .where(and(eq(messages.id, msg.id), eq(messages.status, 'sending')));
    await publishEvent({
      type: 'message.updated',
      conversationId: conv.id,
      inboxId: conv.inboxId,
      messageId: msg.id,
    });
    log.warn(
      { messageId: msg.id, problem: diagnosis.problem, elapsedMs: elapsed },
      'bridge unreachable; parking outbound message for retry',
    );
    await job.moveToDelayed(Date.now() + retryDelayFor(elapsed), token);
    throw new DelayedError();
  }

  const message = `Gave up after ${Math.round(MAX_RETRY_WINDOW_MS / 3_600_000)}h. ${diagnosis.message} ${diagnosis.hint}`;
  await failMessage(msg.id, conv, message);
  log.error({ messageId: msg.id, problem: diagnosis.problem }, 'outbound send failed');
  throw new Error(message); // let BullMQ record the failure
}

type MessageRow = typeof messages.$inferSelect & {
  attachments?: { storageKey: string | null; fileName: string | null; mimeType: string | null }[];
};
type ConversationRow = typeof conversations.$inferSelect;
type ConnectionRow = typeof channelConnections.$inferSelect;

type SendOutcome =
  | { ok: true; providerGuid: string | undefined }
  | {
      ok: false;
      transient: boolean;
      diagnosis: ReturnType<typeof diagnoseConnectionError>;
      error: Error;
    };

/** One attempt through one Mac. Never throws; the caller decides what a failure means. */
async function attemptSend(
  msg: MessageRow,
  conv: ConversationRow,
  connection: ConnectionRow,
  minIntervalMs: number,
): Promise<SendOutcome> {
  const db = getDb();
  const client = clientFor(connection);
  const method: BBSendMethod = connection.capabilities?.privateApi ? 'private-api' : 'apple-script';

  await db.update(messages).set({ status: 'sending' }).where(eq(messages.id, msg.id));
  await publishEvent({
    type: 'message.updated',
    conversationId: conv.id,
    inboxId: conv.inboxId,
    messageId: msg.id,
  });

  try {
    // Pace sends per number to stay under Apple's iMessage throttling.
    await awaitSendSlot(connection.id, minIntervalMs);

    const attachment = msg.attachments?.find((a) => a.storageKey);
    let providerGuid: string | undefined;
    const newTo = newChatAddress(conv);

    if (newTo) {
      const chat = await client.createChat({
        addresses: [newTo],
        message: msg.body ?? '',
        tempGuid: msg.tempGuid!,
        method,
      });
      await adoptChat(conv, msg, chat?.guid);
    } else if (attachment?.storageKey) {
      const bytes = await getObjectBytes(attachment.storageKey);
      const result = await client.sendAttachment({
        chatGuid: conv.providerChatGuid,
        tempGuid: msg.tempGuid!,
        file: bytes,
        fileName: attachment.fileName ?? 'attachment',
        contentType: attachment.mimeType ?? undefined,
        message: msg.body ?? undefined,
        method,
      });
      providerGuid = result?.guid;
    } else {
      const result = await client.sendText({
        chatGuid: conv.providerChatGuid,
        tempGuid: msg.tempGuid!,
        message: msg.body ?? '',
        method,
        selectedMessageGuid: msg.replyToMessageGuid ?? undefined,
      });
      providerGuid = result?.guid;
    }

    // Optionally clear the unread badge / send a read receipt on reply.
    const inboxSettings = (
      await db.query.inboxes.findFirst({ where: (i, { eq: e }) => e(i.id, conv.inboxId) })
    )?.settings;
    if (inboxSettings?.markReadOnReply) {
      await client.markRead(conv.providerChatGuid).catch(() => {});
    }
    return { ok: true, providerGuid };
  } catch (err) {
    const diagnosis = diagnoseConnectionError(err, connection.serverUrl);
    // The Mac answered, and could not open the chat: waiting won't change that.
    if (newChatAddress(conv) && err instanceof BlueBubblesError && err.type && err.status === 500)
      return {
        ok: false,
        transient: false,
        diagnosis: {
          ...diagnosis,
          message: 'iMessage could not start a chat with this person.',
          hint: 'Their number may not use iMessage.',
        },
        error: err,
      };
    return {
      ok: false,
      transient: TRANSIENT_PROBLEMS.has(diagnosis.problem),
      diagnosis,
      error: err as Error,
    };
  }
}

/**
 * Mark the message sent, note which Mac carried it when that wasn't the usual
 * one, and keep the conversation pinned to the number the customer now sees.
 */
async function recordRoute(
  messageId: string,
  conv: ConversationRow,
  via: ConnectionRow,
  home: ConnectionRow,
  providerGuid: string | undefined,
) {
  const db = getDb();
  const failedOver = via.id !== home.id;
  const current = await db.query.messages.findFirst({
    where: eq(messages.id, messageId),
    columns: { metadata: true, providerMessageGuid: true, status: true, sentAt: true },
  });
  const { sendUncertainAt: _at, sendUncertainVia: _via, ...metadata } = current?.metadata ?? {};
  await db
    .update(messages)
    .set({
      // The echo (and even a delivery receipt) can land before the send
      // request returns; "sent" must not overwrite "delivered".
      status: advanceStatus(current?.status ?? 'sending', 'sent'),
      sentAt: current?.sentAt ?? new Date(),
      providerMessageGuid: current?.providerMessageGuid ?? providerGuid ?? null,
      error: null,
      metadata: failedOver ? { ...metadata, sentVia: via.id, failover: true } : metadata,
    })
    .where(eq(messages.id, messageId));

  // A backup on the SAME number leaves the conversation on its home Mac, so
  // the primary takes over again once it's back. A DIFFERENT number moves the
  // conversation: the customer now knows us by that number, so stay on it.
  const sticky = sameNumber(via, home) ? home.id : via.id;
  if (conv.connectionId !== sticky) {
    await db
      .update(conversations)
      .set({ connectionId: sticky })
      .where(eq(conversations.id, conv.id));
  }
  if (failedOver) {
    log.info(
      { messageId, from: home.id, via: via.id, changesNumber: !sameNumber(via, home) },
      'reply sent through a backup connection',
    );
  }

  await publishEvent({
    type: 'message.updated',
    conversationId: conv.id,
    inboxId: conv.inboxId,
    messageId,
  });
}

/** Where and when a send timed out, if the message's last attempt did. */
function uncertainSend(msg: MessageRow): { at: number; via: string | null } | null {
  const at = msg.metadata?.sendUncertainAt;
  if (typeof at !== 'string') return null;
  const ms = Date.parse(at);
  if (Number.isNaN(ms)) return null;
  const via = msg.metadata?.sendUncertainVia;
  return { at: ms, via: typeof via === 'string' ? via : null };
}

async function markSendUncertain(messageId: string, connectionId: string, attemptedAt: number) {
  const db = getDb();
  const row = await db.query.messages.findFirst({
    where: eq(messages.id, messageId),
    columns: { metadata: true },
  });
  await db
    .update(messages)
    .set({
      metadata: {
        ...(row?.metadata ?? {}),
        sendUncertainAt: new Date(attemptedAt).toISOString(),
        sendUncertainVia: connectionId,
      },
    })
    .where(eq(messages.id, messageId));
}

/**
 * Did a send that timed out actually go out? Looks for our own message with
 * the same text in the chat since the attempt.
 *
 * 'sent' reconciles the row (the webhook echo may have done so already),
 * 'not-sent' clears the marker so the caller can send, and 'unknown' means the
 * Mac couldn't be asked — the caller waits rather than guess.
 */
async function checkUncertainSend(
  msg: MessageRow,
  conv: ConversationRow,
  connection: ConnectionRow,
  attemptedAt: number,
): Promise<'sent' | 'not-sent' | 'unknown'> {
  const db = getDb();
  let recent: BBMessage[] = [];
  let chatGuid = conv.providerChatGuid;
  try {
    // A chat we were just opening has no confirmed id yet, only likely ones.
    const opening = newChatAddress(conv);
    const guids = opening
      ? [...new Set([chatGuid, ...['iMessage', 'any', 'SMS'].map((s) => `${s};-;${opening}`)])]
      : [chatGuid];
    for (const guid of guids) {
      const found = await clientFor(connection)
        .getChatMessages(guid, { after: attemptedAt - 2 * 60_000, limit: 50, sort: 'DESC' })
        .catch((err: unknown) => {
          if (opening && err instanceof BlueBubblesError && err.status === 404) return [];
          throw err;
        });
      if (!recent.length && found?.length) {
        recent = found;
        chatGuid = guid;
      }
    }
  } catch (err) {
    log.warn(
      { messageId: msg.id, err: (err as Error).message },
      'could not confirm a timed-out send; waiting',
    );
    return 'unknown';
  }

  const { sendUncertainAt: _at, sendUncertainVia: _via, ...metadata } = msg.metadata ?? {};
  const match = recent.find((m) => isEchoOfSend(m, { body: msg.body, attemptedAt }));
  if (!match) {
    await db.update(messages).set({ metadata }).where(eq(messages.id, msg.id));
    msg.metadata = metadata;
    return 'not-sent';
  }

  if (newChatAddress(conv)) await adoptChat(conv, msg, chatGuid);

  // Only claim the guid if nothing else has (the echo may own it already).
  const taken = match.guid
    ? await db.query.messages.findFirst({
        where: eq(messages.providerMessageGuid, match.guid),
        columns: { id: true },
      })
    : undefined;
  await db
    .update(messages)
    .set({
      status: advanceStatus(msg.status, 'sent'),
      sentAt: new Date(match.dateCreated ?? attemptedAt),
      error: null,
      metadata,
      ...(match.guid && !taken ? { providerMessageGuid: match.guid } : {}),
    })
    .where(eq(messages.id, msg.id));
  await publishEvent({
    type: 'message.updated',
    conversationId: conv.id,
    inboxId: conv.inboxId,
    messageId: msg.id,
  });
  log.info({ messageId: msg.id }, 'timed-out send had gone through; not resending');
  return 'sent';
}

async function failMessage(messageId: string, conv: ConversationRow, error: string) {
  await getDb().update(messages).set({ status: 'failed', error }).where(eq(messages.id, messageId));
  await publishEvent({
    type: 'message.updated',
    conversationId: conv.id,
    inboxId: conv.inboxId,
    messageId,
  });
}

type OutboundMessage = typeof messages.$inferSelect & {
  attachments?: { storageKey: string | null; fileName: string | null; mimeType: string | null }[];
};
type OutboundConversation = typeof conversations.$inferSelect;

/** Matrix failures worth waiting out rather than failing the message. */
function isTransientMatrixError(err: unknown): boolean {
  if (err instanceof MatrixError) {
    return err.status === undefined || err.status === 429 || err.status >= 500;
  }
  return true; // network errors, timeouts
}

/**
 * Send one queued message into a bridged chat. The Matrix transaction id is
 * the message's tempGuid, so when our own event comes back through /sync the
 * ingest path reconciles it instead of storing a duplicate — exactly like the
 * BlueBubbles echo.
 */
async function sendViaMatrix(
  job: Job<OutboundJob>,
  token: string | undefined,
  msg: OutboundMessage,
  conv: OutboundConversation,
): Promise<void> {
  const db = getDb();
  const { client, connection } = await loadMatrixConnection(job.data.connectionId);
  const roomId = conv.providerChatGuid;
  const txnBase = msg.tempGuid ?? msg.id;

  await withChatLock(conv.id, async () => {
    await db.update(messages).set({ status: 'sending' }).where(eq(messages.id, msg.id));
    await publishEvent({
      type: 'message.updated',
      conversationId: conv.id,
      inboxId: connection.inboxId,
      messageId: msg.id,
    });

    try {
      const replyTo = msg.replyToMessageGuid
        ? { 'm.relates_to': { 'm.in_reply_to': { event_id: msg.replyToMessageGuid } } }
        : {};
      const attachment = msg.attachments?.find((a) => a.storageKey);
      let eventId: string;

      if (attachment?.storageKey) {
        const bytes = await getObjectBytes(attachment.storageKey);
        const fileName = attachment.fileName ?? 'attachment';
        const mimeType = attachment.mimeType ?? 'application/octet-stream';
        const mxc = await client.upload(bytes, fileName, mimeType);
        const caption = msg.body?.trim();
        // Caption in the same event (Matrix 1.10 `filename` + `body`); bridges
        // that predate it still deliver the file, they just drop the caption.
        const sent = await client.sendEvent(
          roomId,
          'm.room.message',
          {
            msgtype: msgtypeForMime(mimeType),
            body: caption || fileName,
            ...(caption ? { filename: fileName } : {}),
            url: mxc,
            info: { mimetype: mimeType, size: bytes.byteLength },
            ...replyTo,
          },
          txnBase,
        );
        eventId = sent.event_id;
      } else {
        const sent = await client.sendEvent(
          roomId,
          'm.room.message',
          { msgtype: 'm.text', body: msg.body ?? '', ...replyTo },
          txnBase,
        );
        eventId = sent.event_id;
      }

      await db
        .update(messages)
        .set({ status: 'sent', sentAt: new Date(), providerMessageGuid: eventId, error: null })
        .where(eq(messages.id, msg.id));

      const inboxSettings = (
        await db.query.inboxes.findFirst({ where: (i, { eq: e }) => e(i.id, conv.inboxId) })
      )?.settings;
      if (inboxSettings?.markReadOnReply) {
        await client.markRead(roomId, eventId).catch(() => {});
      }

      await publishEvent({
        type: 'message.updated',
        conversationId: conv.id,
        inboxId: connection.inboxId,
        messageId: msg.id,
      });
    } catch (err) {
      const elapsed = Date.now() - dueSince(job, msg);
      const explained = describeMatrixError(err, connection.serverUrl);
      if (isTransientMatrixError(err) && elapsed < MAX_RETRY_WINDOW_MS) {
        await db
          .update(messages)
          .set({ status: 'queued', error: `Waiting to send — ${explained}` })
          .where(eq(messages.id, msg.id));
        await publishEvent({
          type: 'message.updated',
          conversationId: conv.id,
          inboxId: connection.inboxId,
          messageId: msg.id,
        });
        await job.moveToDelayed(Date.now() + retryDelayFor(elapsed), token);
        throw new DelayedError();
      }
      await db
        .update(messages)
        .set({ status: 'failed', error: explained })
        .where(eq(messages.id, msg.id));
      await publishEvent({
        type: 'message.updated',
        conversationId: conv.id,
        inboxId: connection.inboxId,
        messageId: msg.id,
      });
      log.error({ messageId: msg.id, err: (err as Error).message }, 'bridged send failed');
      throw err;
    }
  });
}
