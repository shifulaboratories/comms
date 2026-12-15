'use server';

import { revalidatePath } from 'next/cache';
import { eq, count, asc } from '@comms/db';
import { inboxes, channelConnections } from '@comms/db';
import {
  BlueBubblesClient,
  encryptSecret,
  decryptSecret,
  randomToken,
  loadConfig,
  enqueueMaintenance,
  COMMS_WEBHOOK_EVENTS,
  COMMS_WEBHOOK_VERSION,
  checkServerUrl,
  describeConnectionError,
  diagnoseConnectionError,
  type ConnectionProblem,
  logger,
} from '@comms/core';
import { db } from '@/server/db';
import { requirePermission } from '@/lib/session';
import { readLocalBlueBubbles } from '@/server/local-bluebubbles';
import { rememberRequestOrigin, webhookBaseUrl } from '@/server/public-url';
import { testBridgedConnection } from './channels';

const log = logger.child({ action: 'connections' });

export type ConnectResult =
  | {
      ok: true;
      connectionId: string;
      privateApi: boolean;
      webhookRegistered: boolean;
      /** True when we reattached to an existing inbox instead of making a new one. */
      adopted: boolean;
    }
  | { ok: false; error: string };

/**
 * One-click connect for BlueBubbles on the same Mac, when Comms runs inside the
 * Mac app. The address and password come from the file the app maintains, read
 * here on the server so the password never reaches the browser.
 */
export async function connectLocalBlueBubbles(
  input: { name?: string } = {},
): Promise<ConnectResult> {
  await requirePermission('inboxes.manage');
  const local = readLocalBlueBubbles();
  if (!local) {
    return {
      ok: false,
      error:
        "Comms can't see BlueBubbles on this Mac right now. Open the Comms menu bar app and check that BlueBubbles shows as ready.",
    };
  }
  return connectBlueBubbles({ name: input.name ?? 'iMessage', ...local });
}

/**
 * Connect a BlueBubbles server: validate credentials, persist an encrypted
 * connection, register the inbound webhook, and queue an initial history sync.
 */
export async function connectBlueBubbles(input: {
  name: string;
  serverUrl: string;
  password: string;
  /**
   * Attach this Mac to an EXISTING inbox instead of creating one: a backup
   * Mac for the same number, or another number pooled into the same inbox.
   * Omitted, everything behaves exactly as a first-time connect.
   */
  inboxId?: string;
  /** What to call this Mac in alerts, e.g. "Office Mac mini". */
  label?: string;
}): Promise<ConnectResult> {
  await requirePermission('inboxes.manage');
  const cfg = loadConfig();

  const serverUrl = input.serverUrl.trim().replace(/\/+$/, '');
  const password = input.password.trim();
  if (!password) return { ok: false, error: 'The BlueBubbles password is required.' };

  // Catch addresses that can never work from a hosted deployment before we
  // waste a request and surface an opaque "fetch failed".
  const urlProblem = checkServerUrl(serverUrl);
  if (urlProblem) return { ok: false, error: `${urlProblem.message} ${urlProblem.hint}` };

  // 1. Validate by hitting the server.
  const probe = new BlueBubblesClient({ serverUrl, password });
  let privateApi = false;
  let serverVersion: string | undefined;
  let osVersion: string | undefined;
  let detectedAddress: string | null = null;
  try {
    const info = await probe.serverInfo();
    privateApi = Boolean(info.private_api);
    serverVersion = info.server_version;
    osVersion = info.os_version;
    detectedAddress =
      [info.detected_imessage, info.detected_icloud]
        .find((v): v is string => typeof v === 'string' && v.trim().length > 0)
        ?.trim() ?? null;
  } catch (err) {
    return { ok: false, error: describeConnectionError(err, serverUrl) };
  }

  let inbox: typeof inboxes.$inferSelect | undefined;
  let adopted = false;
  let priority = 0;

  if (input.inboxId) {
    // 2a. Adding a Mac to an inbox that already has one.
    inbox = await db.query.inboxes.findFirst({ where: eq(inboxes.id, input.inboxId) });
    if (!inbox) return { ok: false, error: 'That inbox no longer exists.' };
    const existing = await db.query.channelConnections.findMany({
      where: eq(channelConnections.inboxId, inbox.id),
      columns: { serverUrl: true, priority: true },
    });
    if (existing.some((c) => c.serverUrl === serverUrl)) {
      return { ok: false, error: 'That Mac is already connected to this inbox.' };
    }
    priority = existing.reduce((max, c) => Math.max(max, c.priority + 1), 0);
    adopted = true;
  } else {
    // 2. Reuse an orphaned inbox if there is one, otherwise create.
    //
    //    Disconnecting removes the connection but leaves the inbox (it still
    //    owns the conversation history). Without this, reconnecting the same
    //    number produced a SECOND inbox and stranded the history in the first —
    //    the single most confusing thing this app could do.
    const allInboxes = await db.query.inboxes.findMany({ with: { connections: true } });
    // iMessage inboxes only — an emptied "Other apps" inbox must not be
    // repurposed into an iMessage number.
    const orphan = allInboxes.find(
      (i) => i.connections.length === 0 && i.channelType === 'imessage',
    );

    if (orphan) {
      const [updated] = await db
        .update(inboxes)
        .set({
          name: input.name.trim() || orphan.name,
          settings: { ...orphan.settings, sendTypingIndicators: privateApi },
        })
        .where(eq(inboxes.id, orphan.id))
        .returning();
      inbox = updated;
      adopted = true;
    } else {
      const [countRow] = await db.select({ value: count() }).from(inboxes);
      const inboxCount = Number(countRow?.value ?? 0);
      const [created] = await db
        .insert(inboxes)
        .values({
          name: input.name.trim() || 'iMessage',
          channelType: 'imessage',
          isDefault: inboxCount === 0,
          settings: { markReadOnReply: false, sendTypingIndicators: privateApi },
        })
        .returning();
      inbox = created;
    }
  }
  if (!inbox) return { ok: false, error: 'Failed to create inbox.' };

  // 3. Persist the connection with the encrypted password.
  const webhookSecret = randomToken(24);
  const [connection] = await db
    .insert(channelConnections)
    .values({
      inboxId: inbox.id,
      provider: 'bluebubbles',
      serverUrl,
      credentialsEncrypted: encryptSecret(password, cfg.appSecret),
      webhookSecret,
      status: 'connected',
      lastHeartbeatAt: new Date(),
      webhookVersion: COMMS_WEBHOOK_VERSION,
      capabilities: { privateApi, serverVersion, macosVersion: osVersion },
      priority,
      label: input.label?.trim() || null,
      address: detectedAddress,
    })
    .returning();
  if (!connection) return { ok: false, error: 'Failed to save connection.' };

  // 4. Register the inbound webhook (best-effort: a localhost APP_URL can't be reached).
  let webhookRegistered = false;
  try {
    await rememberRequestOrigin();
    const webhookUrl = `${await webhookBaseUrl()}/api/webhooks/bluebubbles/${connection.id}?secret=${webhookSecret}`;
    const hook = await probe.registerWebhook(webhookUrl, COMMS_WEBHOOK_EVENTS);
    await db
      .update(channelConnections)
      .set({ providerWebhookId: String(hook.id) })
      .where(eq(channelConnections.id, connection.id));
    webhookRegistered = true;
  } catch (err) {
    log.warn({ err: (err as Error).message }, 'webhook registration failed (will need retry)');
    await db
      .update(channelConnections)
      .set({ lastError: `Webhook registration failed: ${(err as Error).message}` })
      .where(eq(channelConnections.id, connection.id));
  }

  // 5. Kick off a history backfill, heartbeat, and an initial contact sync so
  //    conversations show real names instead of raw phone numbers.
  await enqueueMaintenance({ type: 'backfill', connectionId: connection.id }).catch(() => {});
  await enqueueMaintenance({ type: 'heartbeat', connectionId: connection.id }).catch(() => {});
  await enqueueMaintenance({ type: 'contactSync', connectionId: connection.id }).catch(() => {});

  revalidatePath('/settings/inboxes');
  revalidatePath('/inbox');
  return { ok: true, connectionId: connection.id, privateApi, webhookRegistered, adopted };
}

/**
 * Update a connection's server URL (and optionally its password) IN PLACE.
 *
 * This exists because tunnel URLs rotate (Cloudflare quick tunnels change on
 * every BlueBubbles restart). Before this action the only path was
 * connectBlueBubbles, which creates a brand-new inbox — duplicating the inbox
 * and stranding all conversation history. Editing in place keeps the same
 * inbox, conversations, and webhook secret; only the transport address moves.
 */
export async function updateConnectionServerUrl(input: {
  connectionId: string;
  serverUrl: string;
  /** Optional: also rotate the password. Blank/omitted keeps the stored one. */
  password?: string;
}): Promise<{ ok: boolean; privateApi?: boolean; webhookRegistered?: boolean; error?: string }> {
  await requirePermission('inboxes.manage');
  const cfg = loadConfig();

  const conn = await db.query.channelConnections.findFirst({
    where: eq(channelConnections.id, input.connectionId),
  });
  if (!conn) return { ok: false, error: 'Connection not found.' };

  const serverUrl = input.serverUrl.trim().replace(/\/+$/, '');
  const urlProblem = checkServerUrl(serverUrl);
  if (urlProblem) return { ok: false, error: `${urlProblem.message} ${urlProblem.hint}` };
  const password =
    input.password?.trim() || decryptSecret(conn.credentialsEncrypted, cfg.appSecret);

  // 1. Verify the new address actually answers with these credentials before
  //    touching the stored row — a typo must not take a working channel down.
  const probe = new BlueBubblesClient({ serverUrl, password });
  let privateApi = false;
  let serverVersion: string | undefined;
  let osVersion: string | undefined;
  try {
    const info = await probe.serverInfo();
    privateApi = Boolean(info.private_api);
    serverVersion = info.server_version;
    osVersion = info.os_version;
  } catch (err) {
    return { ok: false, error: describeConnectionError(err, serverUrl) };
  }

  // 2. Persist the move. Same row, same inbox, same webhook secret.
  await db
    .update(channelConnections)
    .set({
      serverUrl,
      ...(input.password?.trim()
        ? { credentialsEncrypted: encryptSecret(input.password.trim(), cfg.appSecret) }
        : {}),
      status: 'connected',
      lastHeartbeatAt: new Date(),
      lastError: null,
      capabilities: { privateApi, serverVersion, macosVersion: osVersion },
    })
    .where(eq(channelConnections.id, conn.id));

  // 3. Re-register the webhook against the new server. The old registration
  //    lives on the old (dead) server, so deleting it is best-effort only.
  let webhookRegistered = false;
  try {
    const existing = await probe
      .listWebhooks()
      .catch(() => [] as { id: number | string; url: string }[]);
    for (const hook of existing) {
      if (hook.url?.includes(`/api/webhooks/bluebubbles/${conn.id}`)) {
        await probe.deleteWebhook(hook.id).catch(() => {});
      }
    }
    await rememberRequestOrigin();
    const url = `${await webhookBaseUrl()}/api/webhooks/bluebubbles/${conn.id}?secret=${conn.webhookSecret}`;
    const hook = await probe.registerWebhook(url, COMMS_WEBHOOK_EVENTS);
    await db
      .update(channelConnections)
      .set({ providerWebhookId: String(hook.id) })
      .where(eq(channelConnections.id, conn.id));
    webhookRegistered = true;
  } catch (err) {
    log.warn({ err: (err as Error).message }, 'webhook re-registration after URL change failed');
    await db
      .update(channelConnections)
      .set({ lastError: `Webhook registration failed: ${(err as Error).message}` })
      .where(eq(channelConnections.id, conn.id));
  }

  // 4. Backfill anything missed while the old URL was dead.
  await enqueueMaintenance({ type: 'backfill', connectionId: conn.id }).catch(() => {});
  await enqueueMaintenance({ type: 'heartbeat', connectionId: conn.id }).catch(() => {});

  revalidatePath('/settings/inboxes');
  return { ok: true, privateApi, webhookRegistered };
}

export type VerifyResult =
  | { ok: true; privateApi: boolean; serverVersion?: string; macosVersion?: string }
  | { ok: false; problem: ConnectionProblem; message: string; hint: string };

/**
 * Check a URL + password WITHOUT saving anything, and translate whatever went
 * wrong into something a non-technical person can act on. Used by the guided
 * setup so step 6 can say "that password doesn't match" instead of surfacing a
 * raw HTTP error.
 */
export async function verifyBlueBubbles(input: {
  serverUrl: string;
  password: string;
}): Promise<VerifyResult> {
  await requirePermission('inboxes.manage');

  const serverUrl = input.serverUrl.trim().replace(/\/+$/, '');
  const password = input.password.trim();

  const urlProblem = checkServerUrl(serverUrl);
  if (urlProblem) {
    return {
      ok: false,
      problem: urlProblem.problem,
      message: urlProblem.message,
      hint: urlProblem.hint,
    };
  }
  if (!password) {
    return {
      ok: false,
      problem: 'password',
      message: 'You need to enter your BlueBubbles password.',
      hint: 'This is the password you chose inside the BlueBubbles app on your Mac — not your Apple ID password.',
    };
  }

  try {
    const info = await new BlueBubblesClient({
      serverUrl,
      password,
      timeoutMs: 12_000,
    }).serverInfo();
    return {
      ok: true,
      privateApi: Boolean(info.private_api),
      serverVersion: info.server_version,
      macosVersion: info.os_version,
    };
  } catch (err) {
    const d = diagnoseConnectionError(err, serverUrl);
    return { ok: false, problem: d.problem, message: d.message, hint: d.hint };
  }
}

/** Re-test a connection and refresh its capabilities. */
export async function testConnection(
  connectionId: string,
): Promise<{ ok: boolean; privateApi?: boolean; error?: string }> {
  await requirePermission('inboxes.manage');
  const cfg = loadConfig();
  const conn = await db.query.channelConnections.findFirst({
    where: eq(channelConnections.id, connectionId),
  });
  if (!conn) return { ok: false, error: 'Connection not found.' };
  if (conn.provider === 'matrix') return testBridgedConnection(connectionId);

  try {
    const client = new BlueBubblesClient({
      serverUrl: conn.serverUrl,
      password: decryptSecret(conn.credentialsEncrypted, cfg.appSecret),
    });
    const info = await client.serverInfo();
    await db
      .update(channelConnections)
      .set({
        status: 'connected',
        lastHeartbeatAt: new Date(),
        lastError: null,
        capabilities: {
          privateApi: Boolean(info.private_api),
          serverVersion: info.server_version,
          macosVersion: info.os_version,
        },
      })
      .where(eq(channelConnections.id, connectionId));
    revalidatePath('/settings/inboxes');
    return { ok: true, privateApi: Boolean(info.private_api) };
  } catch (err) {
    const explained = describeConnectionError(err, conn.serverUrl);
    await db
      .update(channelConnections)
      .set({ status: 'error', lastError: explained })
      .where(eq(channelConnections.id, connectionId));
    revalidatePath('/settings/inboxes');
    return { ok: false, error: explained };
  }
}

/**
 * Trigger a contact sync immediately and report what it did, so a sync that
 * quietly matches nothing is visible instead of mysterious.
 */
export async function syncContactsNow(
  connectionId: string,
): Promise<{ ok: boolean; error?: string }> {
  await requirePermission('inboxes.manage');
  try {
    await enqueueMaintenance({ type: 'contactSync', connectionId });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

/** Re-register the webhook (e.g. after the public URL changes). */
export async function reRegisterWebhook(
  connectionId: string,
): Promise<{ ok: boolean; error?: string }> {
  await requirePermission('inboxes.manage');
  const cfg = loadConfig();
  const conn = await db.query.channelConnections.findFirst({
    where: eq(channelConnections.id, connectionId),
  });
  if (!conn) return { ok: false, error: 'Connection not found.' };
  if (conn.provider !== 'bluebubbles') return { ok: true }; // no webhook to register

  try {
    const client = new BlueBubblesClient({
      serverUrl: conn.serverUrl,
      password: decryptSecret(conn.credentialsEncrypted, cfg.appSecret),
    });
    if (conn.providerWebhookId) {
      await client.deleteWebhook(conn.providerWebhookId).catch(() => {});
    }
    await rememberRequestOrigin();
    const url = `${await webhookBaseUrl()}/api/webhooks/bluebubbles/${conn.id}?secret=${conn.webhookSecret}`;
    const hook = await client.registerWebhook(url, COMMS_WEBHOOK_EVENTS);
    await db
      .update(channelConnections)
      .set({ providerWebhookId: String(hook.id), lastError: null })
      .where(eq(channelConnections.id, connectionId));
    revalidatePath('/settings/inboxes');
    return { ok: true };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

export async function updateInboxSettings(
  inboxId: string,
  settings: {
    autoAssign?: boolean;
    assignStrategy?: 'round_robin' | 'least_busy';
    markReadOnReply?: boolean;
    csatEnabled?: boolean;
    csatMessage?: string;
    /** Fallback signature for replies from this number (see server/signature). */
    signature?: string;
    /** Reply from another number in this inbox when the conversation's number is offline. */
    failoverAcrossNumbers?: boolean;
  },
): Promise<{ ok: boolean }> {
  await requirePermission('inboxes.manage');
  const inbox = await db.query.inboxes.findFirst({ where: eq(inboxes.id, inboxId) });
  if (!inbox) return { ok: false };
  await db
    .update(inboxes)
    .set({ settings: { ...inbox.settings, ...settings } })
    .where(eq(inboxes.id, inboxId));
  revalidatePath('/settings/inboxes');
  return { ok: true };
}

export async function disconnect(connectionId: string): Promise<{ ok: boolean }> {
  await requirePermission('inboxes.manage');
  const cfg = loadConfig();
  const conn = await db.query.channelConnections.findFirst({
    where: eq(channelConnections.id, connectionId),
  });
  if (conn) {
    try {
      if (conn.provider === 'bluebubbles' && conn.providerWebhookId) {
        const client = new BlueBubblesClient({
          serverUrl: conn.serverUrl,
          password: decryptSecret(conn.credentialsEncrypted, cfg.appSecret),
        });
        await client.deleteWebhook(conn.providerWebhookId).catch(() => {});
      }
    } catch {
      /* best effort */
    }
    await db.delete(channelConnections).where(eq(channelConnections.id, connectionId));
  }
  revalidatePath('/settings/inboxes');
  return { ok: true };
}

/**
 * Set (or clear, with an empty string) the incoming-webhook URL that gets a
 * message when a Mac behind this inbox goes offline or comes back. Slack and
 * Discord webhook URLs both work. Stored encrypted; never sent back to the
 * browser, only whether one is set.
 */
export async function setInboxAlertWebhook(
  inboxId: string,
  url: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  await requirePermission('inboxes.manage');
  const inbox = await db.query.inboxes.findFirst({ where: eq(inboxes.id, inboxId) });
  if (!inbox) return { ok: false, error: 'Inbox not found.' };
  const trimmed = url.trim();
  if (trimmed) {
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      return { ok: false, error: "That doesn't look like a URL." };
    }
    if (parsed.protocol !== 'https:') {
      return { ok: false, error: 'Use the https:// webhook URL your chat app gives you.' };
    }
  }
  const { alertWebhookUrlEncrypted: _old, ...rest } = inbox.settings;
  const cfg = loadConfig();
  await db
    .update(inboxes)
    .set({
      settings: trimmed
        ? { ...rest, alertWebhookUrlEncrypted: encryptSecret(trimmed, cfg.appSecret) }
        : rest,
    })
    .where(eq(inboxes.id, inboxId));
  revalidatePath('/settings/inboxes');
  return { ok: true };
}

/** Send a test alert to the inbox's webhook so the operator can see it land. */
export async function testInboxAlertWebhook(
  inboxId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  await requirePermission('inboxes.manage');
  const inbox = await db.query.inboxes.findFirst({ where: eq(inboxes.id, inboxId) });
  const enc = inbox?.settings?.alertWebhookUrlEncrypted;
  if (!inbox || !enc) return { ok: false, error: 'No alert webhook is set for this inbox.' };
  try {
    const res = await fetch(decryptSecret(enc, loadConfig().appSecret), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        text: `Comms · ${inbox.name}: test alert. You'll get a message here when a Mac goes offline or comes back.`,
        content: `Comms · ${inbox.name}: test alert. You'll get a message here when a Mac goes offline or comes back.`,
      }),
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) return { ok: false, error: `The webhook answered ${res.status}.` };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

/**
 * Edit how a Mac takes part in failover: its name, the number it serves, and
 * whether it's paused. Only meaningful once an inbox has more than one Mac.
 */
export async function updateConnectionRouting(input: {
  connectionId: string;
  label?: string;
  /** The iMessage phone number or email this Mac is signed in as. Empty clears it. */
  address?: string;
  paused?: boolean;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  await requirePermission('inboxes.manage');
  const conn = await db.query.channelConnections.findFirst({
    where: eq(channelConnections.id, input.connectionId),
  });
  if (!conn) return { ok: false, error: 'Connection not found.' };
  if (input.paused) {
    const siblings = await db.query.channelConnections.findMany({
      where: eq(channelConnections.inboxId, conn.inboxId),
      columns: { id: true, paused: true },
    });
    if (!siblings.some((c) => c.id !== conn.id && !c.paused)) {
      return {
        ok: false,
        error: "This is the only active Mac for this inbox, so it can't be paused.",
      };
    }
  }
  await db
    .update(channelConnections)
    .set({
      ...(input.label !== undefined ? { label: input.label.trim() || null } : {}),
      ...(input.address !== undefined ? { address: input.address.trim() || null } : {}),
      ...(input.paused !== undefined ? { paused: input.paused } : {}),
    })
    .where(eq(channelConnections.id, conn.id));
  revalidatePath('/settings/inboxes');
  return { ok: true };
}

/** Make this Mac the inbox's primary; the others keep their relative order behind it. */
export async function makePrimaryConnection(
  connectionId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  await requirePermission('inboxes.manage');
  const conn = await db.query.channelConnections.findFirst({
    where: eq(channelConnections.id, connectionId),
  });
  if (!conn) return { ok: false, error: 'Connection not found.' };
  const siblings = await db.query.channelConnections.findMany({
    where: eq(channelConnections.inboxId, conn.inboxId),
    orderBy: [asc(channelConnections.priority), asc(channelConnections.createdAt)],
    columns: { id: true },
  });
  const order = [conn.id, ...siblings.map((c) => c.id).filter((id) => id !== conn.id)];
  for (const [i, id] of order.entries()) {
    await db.update(channelConnections).set({ priority: i }).where(eq(channelConnections.id, id));
  }
  revalidatePath('/settings/inboxes');
  return { ok: true };
}
