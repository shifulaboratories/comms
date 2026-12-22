import {
  CONNECT_JOB_OPTS,
  enqueueIntegration,
  getObjectBytes,
  getRedis,
  isStorageEnabled,
  logger,
} from '@comms/core';
import {
  and,
  connectMessages,
  connectThreads,
  eq,
  getDb,
  type ConnectConnection,
  type ConnectMessage,
} from '@comms/db';
import { ApiError } from '../builtin/http.js';
import { apiFor, SignInExpired } from './api.js';
import { ADAPTERS } from './providers/index.js';
import { enabledConnections, getConnection, recordConnectError } from './store.js';
import type { PushFile, StatusReport } from './types.js';

const log = logger.child({ module: 'connect' });

/** How long a copy waits for a photo that is still coming off the Mac. */
const FILE_WAIT_MS = 2 * 60_000;

export interface Attempt {
  /** No retries are left: record the failure rather than throw it. */
  final: boolean;
}

/** One at a time per conversation, so copies keep their order. */
async function inOrder<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const redis = getRedis();
  const lock = `comms:connect:lock:${key}`;
  const token = `${process.pid}-${Math.random()}`;
  const deadline = Date.now() + 45_000;
  while (!(await redis.set(lock, token, 'PX', 120_000, 'NX'))) {
    if (Date.now() > deadline) throw new Error('Still copying an earlier message; will retry.');
    await new Promise((r) => setTimeout(r, 150));
  }
  try {
    return await fn();
  } finally {
    await redis
      .eval(
        `if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end`,
        1,
        lock,
        token,
      )
      .catch(() => {});
  }
}

async function load(messageId: string) {
  return getDb().query.messages.findFirst({
    where: (m, { eq: e }) => e(m.id, messageId),
    with: {
      attachments: true,
      authorUser: { columns: { name: true } },
      conversation: { with: { contact: { with: { identities: true } } } },
    },
  });
}
type Message = NonNullable<Awaited<ReturnType<typeof load>>>;

/** A message was created or changed: copy it out, or report back how it went. */
export async function mirrorMessage(messageId: string, attempt: Attempt): Promise<string> {
  const connections = await enabledConnections();
  if (!connections.length) return 'off';
  const msg = await load(messageId);
  if (!msg) return 'gone';
  const origin = (msg.metadata.connect as { connectionId?: string; externalId?: string }) ?? null;

  if (origin?.connectionId && origin.externalId) {
    const link = await getDb().query.connectMessages.findFirst({
      where: and(
        eq(connectMessages.connectionId, origin.connectionId),
        eq(connectMessages.externalId, origin.externalId),
      ),
    });
    if (link) await reportMessage(link, msg, attempt);
  }

  const done: string[] = [];
  for (const c of connections) {
    if (c.id === origin?.connectionId || !shouldCopy(msg, c)) continue;
    const outcome = await inOrder(`${c.id}:${msg.conversationId}`, () => copy(c, msg, attempt));
    done.push(`${c.provider}: ${outcome}`);
  }
  return done.join(', ') || 'nothing to do';
}

export function shouldCopy(msg: Message, c: ConnectConnection): boolean {
  const conv = msg.conversation;
  if (conv.inboxId !== c.inboxId || conv.isGroup || !conv.contact) return false;
  if (msg.isPrivateNote || msg.authorType === 'system' || msg.reactionType) return false;
  if (msg.isRetracted) return false;
  // Sign-in codes and robots are nobody's customers, and codes are secrets.
  if (conv.kind === 'otp' || conv.kind === 'automated') return false;
  // Connecting must not replay the past, nor should a later history import.
  const at = msg.sentAt ?? msg.createdAt;
  if (!c.activatedAt || at < c.activatedAt) return false;
  // Ours goes over once it has really left, so an undone or failed reply never does.
  return msg.direction === 'inbound' || ['sent', 'delivered', 'read'].includes(msg.status);
}

async function copy(c: ConnectConnection, msg: Message, attempt: Attempt): Promise<string> {
  const db = getDb();
  const mine = and(eq(connectMessages.connectionId, c.id), eq(connectMessages.messageId, msg.id));
  const existing = await db.query.connectMessages.findFirst({ where: mine });
  if (existing && (existing.externalId || existing.reportedStatus === 'skipped')) return 'done';

  const waiting = msg.attachments.some((a) => a.status === 'pending');
  if (waiting && isStorageEnabled() && Date.now() - msg.createdAt.getTime() < FILE_WAIT_MS) {
    // Storing the file publishes an update too; this is in case that never comes.
    await enqueueIntegration(
      { type: 'connectMessage', messageId: msg.id },
      { ...CONNECT_JOB_OPTS, delay: 20_000 },
    );
    return 'waiting for a file';
  }

  if (existing)
    await db
      .update(connectMessages)
      .set({ error: null })
      .where(eq(connectMessages.id, existing.id));
  else
    await db.insert(connectMessages).values({
      connectionId: c.id,
      conversationId: msg.conversationId,
      messageId: msg.id,
      direction: 'out',
    });

  const thread =
    (await db.query.connectThreads.findFirst({
      where: and(
        eq(connectThreads.connectionId, c.id),
        eq(connectThreads.conversationId, msg.conversationId),
      ),
    })) ?? null;
  const contact = msg.conversation.contact!;
  const address = (kind: string) => contact.identities.find((i) => i.kind === kind)?.value ?? null;
  const { files, missing } = filesOf(msg);

  try {
    const res = await ADAPTERS[c.provider].push(apiFor(c), {
      direction: msg.direction,
      messageId: msg.id,
      conversationId: msg.conversationId,
      text: [msg.body?.trim(), ...missing].filter(Boolean).join('\n'),
      at: msg.sentAt ?? msg.createdAt,
      files,
      contact: {
        id: contact.id,
        name: contact.displayName,
        phone: address('phone'),
        email: address('email'),
      },
      authorName: msg.authorUser?.name ?? null,
      thread,
    });
    if (!res) {
      await db.update(connectMessages).set({ reportedStatus: 'skipped' }).where(mine);
      return 'skipped';
    }
    await db.update(connectMessages).set({ externalId: res.externalId }).where(mine);
    const link = {
      externalContactId: res.externalContactId ?? thread?.externalContactId ?? null,
      externalThreadId: res.externalThreadId ?? thread?.externalThreadId ?? null,
    };
    if (
      !thread ||
      link.externalContactId !== thread.externalContactId ||
      link.externalThreadId !== thread.externalThreadId
    )
      await db
        .insert(connectThreads)
        .values({ connectionId: c.id, conversationId: msg.conversationId, ...link })
        .onConflictDoUpdate({
          target: [connectThreads.connectionId, connectThreads.conversationId],
          set: link,
        });
    if (c.lastError) await recordConnectError(c.id, null);
    return 'copied';
  } catch (err) {
    return failed(err, attempt, c.id, async (message) => {
      await db.update(connectMessages).set({ error: message }).where(mine);
    });
  }
}

function filesOf(msg: Message): { files: PushFile[]; missing: string[] } {
  const files: PushFile[] = [];
  const missing: string[] = [];
  for (const a of msg.attachments) {
    // Apple's own audio format plays nowhere else.
    const key = a.playableStorageKey ?? a.storageKey;
    if (!key) {
      missing.push(a.isVoiceMemo ? '[Voice message in Comms]' : '[Attachment in Comms]');
      continue;
    }
    const converted = a.playableStorageKey && a.playableStorageKey !== a.storageKey;
    const name = a.fileName ?? 'attachment';
    files.push({
      fileName: converted ? `${name.replace(/\.[^.]+$/, '')}.${key.split('.').pop()}` : name,
      mimeType: (converted ? a.playableMimeType : a.mimeType) ?? 'application/octet-stream',
      size: converted ? null : a.sizeBytes,
      bytes: () => getObjectBytes(key),
    });
  }
  return { files, missing };
}

/** Retry what may pass; record what won't, where an admin can see it. */
async function failed(
  err: unknown,
  attempt: Attempt,
  connectionId: string,
  record: (message: string) => Promise<void>,
): Promise<string> {
  const message = (err as Error).message.slice(0, 500);
  const permanent =
    err instanceof SignInExpired ||
    (err instanceof ApiError && err.status < 500 && ![401, 408, 409, 429].includes(err.status));
  if (!permanent && !attempt.final) throw err;
  await record(message);
  await recordConnectError(connectionId, message);
  log.warn({ connectionId, err: message }, 'gave up on an outside inbox call');
  return `failed: ${message}`;
}

// ---- Delivery reports ----------------------------------------------------------

const RANK = { sent: 1, delivered: 2, read: 3, failed: 4 } as const;

async function reportMessage(link: ConnectMessage, msg: Message, attempt: Attempt) {
  if (!(msg.status in RANK)) return;
  // One outside message can be several bubbles: any failure counts, but only
  // the first bubble says it arrived.
  if (msg.status !== 'failed' && msg.id !== link.messageId) return;
  const status = msg.status as StatusReport['status'];
  if (status === 'failed')
    await getDb()
      .update(connectMessages)
      .set({ error: msg.error ?? 'Not delivered.' })
      .where(eq(connectMessages.id, link.id));
  else if (link.error)
    await getDb()
      .update(connectMessages)
      .set({ error: null })
      .where(eq(connectMessages.id, link.id));
  await report(link, status, msg.error, attempt);
}

/** Say that a message was refused before it became one. */
export async function reportRefusal(linkId: string, attempt: Attempt): Promise<string> {
  const link = await getDb().query.connectMessages.findFirst({
    where: eq(connectMessages.id, linkId),
  });
  if (!link?.error || link.messageId) return 'nothing to do';
  return report(link, 'failed', link.error, attempt);
}

async function report(
  link: ConnectMessage,
  status: StatusReport['status'],
  error: string | null,
  attempt: Attempt,
): Promise<string> {
  const db = getDb();
  const c = await getConnection(link.connectionId);
  if (!c || c.status !== 'connected' || !link.externalId) return 'off';
  const adapter = ADAPTERS[c.provider];
  if (!adapter.reports.includes(status)) return 'no equivalent';
  const last = link.reportedStatus as StatusReport['status'] | null;
  // Updates can overtake each other; never report backwards. A resend after a
  // failure is the one step back that is real.
  if (last && last !== 'failed' && RANK[last] >= RANK[status]) return 'already said';
  if (last === 'failed' && status === 'failed') return 'already said';

  const thread =
    link.conversationId &&
    (await db.query.connectThreads.findFirst({
      where: and(
        eq(connectThreads.connectionId, c.id),
        eq(connectThreads.conversationId, link.conversationId),
      ),
    }));
  try {
    await adapter.report(apiFor(c), {
      externalId: link.externalId,
      externalThreadId: thread ? thread.externalThreadId : null,
      status,
      error,
    });
  } catch (err) {
    return failed(err, attempt, c.id, async () => {});
  }
  await db
    .update(connectMessages)
    .set({ reportedStatus: status })
    .where(eq(connectMessages.id, link.id));
  return status;
}
