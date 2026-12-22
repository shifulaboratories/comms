import {
  decryptSecret,
  encryptSecret,
  enqueueIntegration,
  enqueueOutbound,
  loadConfig,
  logger,
  newTempGuid,
  outboundQueue,
  publishEvent,
  randomToken,
} from '@comms/core';
import {
  and,
  channelConnections,
  contacts,
  conversations,
  desc,
  eq,
  getDb,
  inArray,
  isLocalUrl,
  messages,
  notifications,
  pluginInstallations,
  pluginStorage,
  resolveWebhookBaseUrl,
  sql,
  users,
} from '@comms/db';
import type { InboundRequest, InboundUpdate } from '@comms/plugin-sdk';
import { refKey, type ThreadPointer } from './builtin/booking.js';
import { matchContacts } from './crm.js';
import { getLoaded, loadEnabled, recordError, type LoadedPlugin } from './store.js';

const log = logger.child({ module: 'plugins.inbound' });

/**
 * The other direction: things that happen at a vendor (a booking, a payment,
 * an order) arriving in the conversation they belong to.
 *
 *   vendor → POST /api/apps/<installation>/webhook → verified, queued
 *          → worker: app.webhooks.handle() → applyInboundUpdate()
 *
 * Nothing is registered anywhere until an admin installs an app that uses
 * webhooks and leaves them switched on.
 */

const STATUS_KEY = 'comms:webhook';
const THREAD_TTL = 400 * 24 * 3600;
const SEEN_TTL = 60 * 24 * 3600;

export interface WebhookStatus {
  /** The address the vendor was given. */
  url: string | null;
  connected: boolean;
  /** Why it isn't connected, in words an admin can act on. */
  error?: string;
}

/** The app takes webhooks, and its settings haven't switched them off. */
function wantsWebhooks(l: LoadedPlugin): boolean {
  const w = l.plugin.webhooks;
  return Boolean(w && (w.enabled?.(l.ctx) ?? true));
}

export async function webhookStatus(installationId: string): Promise<WebhookStatus | null> {
  const l = await getLoaded(installationId);
  if (!l || !l.installation.enabled || !wantsWebhooks(l)) return null;
  return (await l.ctx.storage.get<WebhookStatus>(STATUS_KEY)) ?? { url: null, connected: false };
}

async function webhookUrl(installationId: string): Promise<string> {
  return `${await resolveWebhookBaseUrl(loadConfig())}/api/apps/${installationId}/webhook`;
}

function storedSecret(l: LoadedPlugin): string | null {
  const enc = l.installation.signingSecretEncrypted;
  if (!enc) return null;
  try {
    return decryptSecret(enc, loadConfig().appSecret);
  } catch {
    return null; // APP_SECRET changed: registering again makes a new one
  }
}

async function saveSecret(installationId: string, value: string) {
  await getDb()
    .update(pluginInstallations)
    .set({ signingSecretEncrypted: encryptSecret(value, loadConfig().appSecret) })
    .where(eq(pluginInstallations.id, installationId));
}

/**
 * Give the vendor this instance's address. Runs after install, after every
 * settings change, and from the worker when the public address moves. Never
 * throws: the outcome is stored for the Apps screen to show.
 */
export async function connectAppWebhooks(installationId: string): Promise<WebhookStatus | null> {
  const l = await getLoaded(installationId);
  if (!l?.plugin.webhooks) return null;
  if (!l.installation.enabled || !wantsWebhooks(l)) {
    await disconnectAppWebhooks(installationId);
    return null;
  }
  const url = await webhookUrl(installationId);
  let status: WebhookStatus;
  if (isLocalUrl(url) || !url.startsWith('https:')) {
    status = {
      url,
      connected: false,
      error: `${l.plugin.manifest.name} can only reach Comms at a public https address. Set one in Settings → Admin → Config → Public address.`,
    };
  } else {
    try {
      const secret = randomToken(32);
      // Saved first, so a delivery that beats connect() back is still accepted.
      await saveSecret(installationId, secret);
      const res = await l.plugin.webhooks.connect(l.ctx, { url, secret });
      if (res?.signingSecret) await saveSecret(installationId, res.signingSecret);
      status = { url, connected: true };
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      log.warn({ plugin: l.installation.pluginId, err: error }, 'could not register webhook');
      status = { url, connected: false, error };
    }
  }
  await l.ctx.storage.set(STATUS_KEY, status);
  return status;
}

export async function disconnectAppWebhooks(installationId: string): Promise<void> {
  const l = await getLoaded(installationId);
  if (!l?.plugin.webhooks) return;
  const had = await l.ctx.storage.get<WebhookStatus>(STATUS_KEY);
  if (!had) return;
  await l.ctx.storage.delete(STATUS_KEY);
  if (!l.plugin.webhooks.disconnect) return;
  try {
    await l.plugin.webhooks.disconnect(l.ctx);
  } catch (err) {
    // The vendor will find the address refusing deliveries and give up by itself.
    log.warn(
      { plugin: l.installation.pluginId, err: (err as Error).message },
      'could not remove webhook registration',
    );
  }
}

/** Register again wherever the address changed or the last try failed. */
export async function ensureAppWebhooks(): Promise<void> {
  for (const l of await loadEnabled('webhooks')) {
    if (!wantsWebhooks(l)) continue;
    const status = await l.ctx.storage.get<WebhookStatus>(STATUS_KEY);
    if (status?.connected && status.url === (await webhookUrl(l.installation.id))) continue;
    await connectAppWebhooks(l.installation.id);
  }
}

/** Never worth keeping in the queue, whoever sends them. */
const DROP_HEADERS = new Set(['cookie', 'authorization']);

/**
 * The web side: check the signature and queue the work. Quick on purpose,
 * because vendors give up on (and eventually switch off) slow endpoints.
 */
export async function receiveAppWebhook(
  installationId: string,
  req: InboundRequest,
): Promise<'accepted' | 'refused'> {
  const l = await getLoaded(installationId);
  if (!l?.installation.enabled || !wantsWebhooks(l)) return 'refused';
  const ok = await l.plugin.webhooks!.verify(l.ctx, req, storedSecret(l) ?? '');
  if (!ok) return 'refused';
  await enqueueIntegration(
    {
      type: 'appWebhook',
      installationId,
      headers: Object.fromEntries(
        Object.entries(req.headers).filter(([k]) => !DROP_HEADERS.has(k)),
      ),
      body: req.body,
    },
    { attempts: 5, backoff: { type: 'exponential', delay: 5000 } },
  );
  return 'accepted';
}

/** The worker side. Safe to run twice for the same delivery. */
export async function processAppWebhook(
  installationId: string,
  req: InboundRequest,
): Promise<unknown> {
  const l = await getLoaded(installationId);
  if (!l?.installation.enabled || !wantsWebhooks(l)) return 'skipped';
  try {
    const results: string[] = [];
    for (const u of await l.plugin.webhooks!.handle(l.ctx, req)) {
      results.push(await applyInboundUpdate(l, u));
    }
    return { results };
  } catch (err) {
    await recordError(installationId, err);
    throw err; // retried; what already landed is remembered by its dedupe key
  }
}

// ---- Applying an update ---------------------------------------------------------

/** Atomically take a key. False when somebody already has it. */
async function claim(installationId: string, key: string): Promise<boolean> {
  const rows = await getDb()
    .insert(pluginStorage)
    .values({
      installationId,
      key,
      value: true,
      expiresAt: new Date(Date.now() + SEEN_TTL * 1000),
    })
    .onConflictDoNothing()
    .returning({ key: pluginStorage.key });
  return rows.length > 0;
}

type Conversation = typeof conversations.$inferSelect;

/**
 * Bring open screens up to date with one message. "updated" even when it is
 * new: "created" would tell webhooks and automations that somebody replied.
 */
const showMessage = (conversationId: string, inboxId: string, messageId: string) =>
  publishEvent({ type: 'message.updated', conversationId, inboxId, messageId });

async function findConversation(
  l: LoadedPlugin,
  u: InboundUpdate,
): Promise<{ conv: Conversation; userId: string | null } | null> {
  const db = getDb();
  for (const key of [
    ...(u.ref ? [refKey(u.ref)] : []),
    `thread:${u.key}`,
    ...(u.previousKey ? [`thread:${u.previousKey}`] : []),
  ]) {
    const p = await l.ctx.storage.get<ThreadPointer>(key);
    if (!p) continue;
    const conv = await db.query.conversations.findFirst({
      where: eq(conversations.id, p.conversationId),
    });
    if (conv) return { conv, userId: p.userId ?? null };
  }
  const contactIds = await matchContacts({
    externalId: '',
    emails: u.emails ?? [],
    phones: u.phones ?? [],
  });
  if (!contactIds.length) return null;
  const conv = await db.query.conversations.findFirst({
    where: and(inArray(conversations.contactId, contactIds), eq(conversations.isGroup, false)),
    orderBy: [desc(sql`coalesce(${conversations.lastMessageAt}, ${conversations.createdAt})`)],
  });
  return conv ? { conv, userId: null } : null;
}

/**
 * Show one update in its conversation, once: the timeline line, a nudge to
 * whoever owns the thread or made the link, and the reminder text if the app asked for one.
 */
export async function applyInboundUpdate(
  l: LoadedPlugin,
  u: InboundUpdate,
): Promise<'applied' | 'duplicate' | 'no-conversation'> {
  const db = getDb();
  const installationId = l.installation.id;
  const seen = `seen:${u.dedupeKey}`;
  if (!(await claim(installationId, seen))) return 'duplicate';
  try {
    if (u.reminder !== undefined) {
      for (const key of [u.key, u.previousKey]) {
        if (key) await cancelReminder(installationId, key);
      }
    }
    const found = await findConversation(l, u);
    if (!found) {
      log.info({ plugin: l.installation.pluginId }, 'no conversation for this update');
      return 'no-conversation';
    }
    const { conv, userId } = found;
    const pointer: ThreadPointer = { conversationId: conv.id, userId };
    await l.ctx.storage.set(`thread:${u.key}`, pointer, THREAD_TTL);

    // Before the line: if queueing fails, the retry hasn't already told the story.
    if (u.reminder) await scheduleReminder(l, conv, u.key, u.reminder);

    if (u.text) {
      const [line] = await db
        .insert(messages)
        .values({
          conversationId: conv.id,
          direction: 'outbound',
          authorType: 'system',
          body: u.text.slice(0, 1000),
          status: 'sent',
          sentAt: new Date(),
          metadata: { app: l.installation.pluginId },
        })
        .returning({ id: messages.id });
      const people = await db
        .select({ id: users.id })
        .from(users)
        .where(
          and(
            inArray(
              users.id,
              [conv.assigneeId, userId].filter((id): id is string => !!id),
            ),
            eq(users.status, 'active'),
          ),
        );
      for (const { id } of people) {
        await db.insert(notifications).values({
          userId: id,
          type: 'system',
          conversationId: conv.id,
          body: u.text.slice(0, 280),
        });
        await publishEvent({ type: 'notification', userId: id });
      }
      if (!people.length && !conv.mutedAt) {
        // Nobody to tell in particular, so the row lights up for everyone.
        await db
          .update(conversations)
          .set({ unreadCount: sql`greatest(${conversations.unreadCount}, 1)` })
          .where(eq(conversations.id, conv.id));
      }
      await showMessage(conv.id, conv.inboxId, line!.id);
    }
    return 'applied';
  } catch (err) {
    await l.ctx.storage.delete(seen).catch(() => {});
    throw err;
  }
}

// ---- Reminder texts ----------------------------------------------------------------

/** What a reminder carries in `messages.metadata.appReminder`. */
export interface AppReminderMeta {
  installationId: string;
  app: string;
  key: string;
  /** Pointless after this (the meeting has started). */
  expiresAt: string;
}

/**
 * Queue a reminder as an ordinary scheduled message: it shows in the thread
 * and on the Scheduled page, anyone can cancel it, and it passes every check
 * a reply does on its way out (STOP, send caps, routing).
 */
async function scheduleReminder(
  l: LoadedPlugin,
  conv: Conversation,
  key: string,
  reminder: NonNullable<InboundUpdate['reminder']>,
): Promise<void> {
  const db = getDb();
  const at = new Date(reminder.at);
  // Booked inside the reminder window: they know, they only just booked it.
  if (!reminder.text || at.getTime() <= Date.now()) return;
  if (conv.contactId) {
    const contact = await db.query.contacts.findFirst({
      where: eq(contacts.id, conv.contactId),
      columns: { optedOutAt: true },
    });
    if (contact?.optedOutAt) return;
  }
  const connection = await db.query.channelConnections.findFirst({
    where: conv.connectionId
      ? eq(channelConnections.id, conv.connectionId)
      : eq(channelConnections.inboxId, conv.inboxId),
  });
  if (!connection) return;
  const meta: AppReminderMeta = {
    installationId: l.installation.id,
    app: l.plugin.manifest.name,
    key,
    expiresAt: reminder.expiresAt,
  };
  const [msg] = await db
    .insert(messages)
    .values({
      conversationId: conv.id,
      direction: 'outbound',
      authorType: 'agent',
      authorUserId: null,
      body: reminder.text,
      status: 'queued',
      tempGuid: newTempGuid(),
      scheduledFor: at,
      metadata: { appReminder: meta },
    })
    .returning({ id: messages.id });
  await enqueueOutbound(
    { messageId: msg!.id, conversationId: conv.id, connectionId: connection.id },
    { jobId: msg!.id, delay: at.getTime() - Date.now() },
  );
  await showMessage(conv.id, conv.inboxId, msg!.id);
}

/** Withdraw the unsent reminder for a booking. One already on its way is left alone. */
export async function cancelReminder(installationId: string, key?: string): Promise<number> {
  const db = getDb();
  const pending = await db
    .select({
      id: messages.id,
      conversationId: messages.conversationId,
      inboxId: conversations.inboxId,
    })
    .from(messages)
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .where(
      and(
        eq(messages.status, 'queued'),
        sql`${messages.metadata}->'appReminder'->>'installationId' = ${installationId}`,
        key === undefined ? undefined : sql`${messages.metadata}->'appReminder'->>'key' = ${key}`,
      ),
    );
  let n = 0;
  for (const m of pending) {
    // The job may be missing (Redis was flushed); a locked one throws.
    const sending = await outboundQueue()
      .remove(m.id)
      .then(() => false)
      .catch(() => true);
    if (sending) continue;
    await db.delete(messages).where(eq(messages.id, m.id));
    await showMessage(m.conversationId, m.inboxId, m.id);
    n++;
  }
  return n;
}

/**
 * Last look before a reminder leaves. A Mac that was asleep for an hour must
 * not text somebody about a meeting that is already over, and an app that was
 * switched off must fall silent.
 */
export async function appReminderHoldReason(
  metadata: Record<string, unknown> | null,
  now = Date.now(),
): Promise<string | null> {
  const meta = metadata?.appReminder as AppReminderMeta | undefined;
  if (!meta) return null;
  if (Date.parse(meta.expiresAt) <= now) return 'it had already started';
  const [row] = await getDb()
    .select({ enabled: pluginInstallations.enabled, settings: pluginInstallations.settings })
    .from(pluginInstallations)
    .where(eq(pluginInstallations.id, meta.installationId))
    .limit(1);
  if (!row?.enabled) return `${meta.app} was switched off`;
  const before = (row.settings as { remindBefore?: string }).remindBefore;
  if (!before || before === 'off') return 'reminders were switched off';
  return null;
}
