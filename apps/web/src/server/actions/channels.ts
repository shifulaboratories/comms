'use server';

import { revalidatePath } from 'next/cache';
import { eq, count } from '@comms/db';
import { inboxes, channelConnections } from '@comms/db';
import {
  MatrixClient,
  normalizeHomeserverUrl,
  describeMatrixError,
  encryptSecret,
  decryptSecret,
  randomToken,
  loadConfig,
  isBridgedNetwork,
  publishEvent,
  logger,
} from '@comms/core';
import { db } from '@/server/db';
import { requirePermission } from '@/lib/session';

const log = logger.child({ action: 'channels' });

/**
 * Optional bridged networks — WhatsApp, Instagram, Messenger, Signal,
 * Telegram, SMS and more — through Beeper's open-source mautrix bridges.
 *
 * Comms signs in to a Matrix account the bridges are logged in to (a Beeper
 * account, or a homeserver you run with the bridges yourself) and reads the
 * bridged chats from it. Nothing is ingested until an admin switches on a
 * network: connecting the account alone just lets Comms see which bridges
 * exist.
 */

export type BridgeConnectResult =
  | { ok: true; connectionId: string; userId: string }
  | { ok: false; error: string };

export async function connectBridgedAccount(input: {
  name: string;
  homeserverUrl: string;
  /** Either an access token… */
  accessToken?: string;
  /** …or a username + password to log in with. */
  username?: string;
  password?: string;
  networks?: string[];
}): Promise<BridgeConnectResult> {
  await requirePermission('inboxes.manage');
  const cfg = loadConfig();
  const homeserverUrl = normalizeHomeserverUrl(input.homeserverUrl);
  if (!homeserverUrl) return { ok: false, error: 'Enter your homeserver address.' };

  let accessToken = input.accessToken?.trim() ?? '';
  let deviceId: string | undefined;
  try {
    if (!accessToken) {
      if (!input.username?.trim() || !input.password) {
        return { ok: false, error: 'Enter an access token, or a username and password.' };
      }
      const login = await MatrixClient.login({
        homeserverUrl,
        username: input.username,
        password: input.password,
        deviceName: 'Comms',
      });
      accessToken = login.accessToken;
      deviceId = login.deviceId;
    }
  } catch (err) {
    return { ok: false, error: describeMatrixError(err, homeserverUrl) };
  }

  let userId: string;
  try {
    const who = await new MatrixClient({ homeserverUrl, accessToken, timeoutMs: 12_000 }).whoami();
    userId = who.user_id;
    deviceId = deviceId ?? who.device_id;
  } catch (err) {
    return { ok: false, error: describeMatrixError(err, homeserverUrl) };
  }

  const existing = await db.query.channelConnections.findMany({
    where: eq(channelConnections.provider, 'matrix'),
  });
  if (existing.some((c) => c.capabilities?.userId === userId)) {
    return { ok: false, error: `${userId} is already connected.` };
  }

  // Reconnecting after a disconnect reattaches to the old inbox (it still owns
  // the history) rather than starting a second, empty one.
  const orphan = (await db.query.inboxes.findMany({ with: { connections: true } })).find(
    (i) => i.channelType === 'multi' && i.connections.length === 0,
  );
  let inbox: typeof inboxes.$inferSelect | undefined = orphan;
  if (!inbox) {
    const [countRow] = await db.select({ value: count() }).from(inboxes);
    [inbox] = await db
      .insert(inboxes)
      .values({
        name: input.name.trim() || 'Other apps',
        channelType: 'multi',
        isDefault: Number(countRow?.value ?? 0) === 0,
        settings: { markReadOnReply: false },
      })
      .returning();
  }
  if (!inbox) return { ok: false, error: 'Failed to create inbox.' };

  const [connection] = await db
    .insert(channelConnections)
    .values({
      inboxId: inbox.id,
      provider: 'matrix',
      serverUrl: homeserverUrl,
      credentialsEncrypted: encryptSecret(accessToken, cfg.appSecret),
      // Unused (no webhook — the worker syncs), but required and harmless.
      webhookSecret: randomToken(24),
      status: 'pending',
      capabilities: { userId, deviceId, detectedNetworks: [] },
      settings: {
        enabledNetworks: (input.networks ?? []).filter(isBridgedNetwork),
        autoJoinInvites: true,
      },
    })
    .returning();
  if (!connection) return { ok: false, error: 'Failed to save connection.' };

  log.info({ connectionId: connection.id, userId }, 'bridged account connected');
  revalidatePath('/settings/inboxes');
  revalidatePath('/inbox');
  return { ok: true, connectionId: connection.id, userId };
}

/**
 * Switch bridged networks on or off for a connection. Turning one ON rewinds
 * the sync position, so recent history from that network is pulled in
 * (duplicates are skipped) instead of only messages from now on.
 */
export async function setBridgedNetworks(input: {
  connectionId: string;
  networks: string[];
}): Promise<{ ok: boolean; error?: string }> {
  await requirePermission('inboxes.manage');
  const conn = await db.query.channelConnections.findFirst({
    where: eq(channelConnections.id, input.connectionId),
  });
  if (!conn || conn.provider !== 'matrix') return { ok: false, error: 'Connection not found.' };

  const next = [...new Set(input.networks.filter(isBridgedNetwork))].sort();
  const before = new Set(conn.settings?.enabledNetworks ?? []);
  const turnedOn = next.some((n) => !before.has(n));

  await db
    .update(channelConnections)
    .set({
      settings: { ...conn.settings, enabledNetworks: next },
      ...(turnedOn ? { syncCursor: null } : {}),
    })
    .where(eq(channelConnections.id, conn.id));
  revalidatePath('/settings/inboxes');
  return { ok: true };
}

/** Re-check the stored token against the homeserver. */
export async function testBridgedConnection(
  connectionId: string,
): Promise<{ ok: boolean; error?: string }> {
  await requirePermission('inboxes.manage');
  const conn = await db.query.channelConnections.findFirst({
    where: eq(channelConnections.id, connectionId),
  });
  if (!conn || conn.provider !== 'matrix') return { ok: false, error: 'Connection not found.' };
  try {
    const client = new MatrixClient({
      homeserverUrl: conn.serverUrl,
      accessToken: decryptSecret(conn.credentialsEncrypted, loadConfig().appSecret),
      timeoutMs: 12_000,
    });
    const who = await client.whoami();
    await db
      .update(channelConnections)
      .set({
        status: 'connected',
        lastHeartbeatAt: new Date(),
        lastError: null,
        capabilities: { ...conn.capabilities, userId: who.user_id },
      })
      .where(eq(channelConnections.id, conn.id));
    await publishEvent({ type: 'connection.status', connectionId, status: 'connected' }).catch(
      () => {},
    );
    revalidatePath('/settings/inboxes');
    return { ok: true };
  } catch (err) {
    const message = describeMatrixError(err, conn.serverUrl);
    await db
      .update(channelConnections)
      .set({ status: 'error', lastError: message })
      .where(eq(channelConnections.id, conn.id));
    revalidatePath('/settings/inboxes');
    return { ok: false, error: message };
  }
}

/** Replace the stored access token (after a logout or token rotation). */
export async function updateBridgedToken(input: {
  connectionId: string;
  accessToken: string;
}): Promise<{ ok: boolean; error?: string }> {
  await requirePermission('inboxes.manage');
  const conn = await db.query.channelConnections.findFirst({
    where: eq(channelConnections.id, input.connectionId),
  });
  if (!conn || conn.provider !== 'matrix') return { ok: false, error: 'Connection not found.' };
  const accessToken = input.accessToken.trim();
  try {
    const who = await new MatrixClient({
      homeserverUrl: conn.serverUrl,
      accessToken,
      timeoutMs: 12_000,
    }).whoami();
    if (conn.capabilities?.userId && who.user_id !== conn.capabilities.userId) {
      return {
        ok: false,
        error: `That token belongs to ${who.user_id}, not ${conn.capabilities.userId}.`,
      };
    }
  } catch (err) {
    return { ok: false, error: describeMatrixError(err, conn.serverUrl) };
  }
  await db
    .update(channelConnections)
    .set({
      credentialsEncrypted: encryptSecret(accessToken, loadConfig().appSecret),
      status: 'pending',
      lastError: null,
    })
    .where(eq(channelConnections.id, conn.id));
  revalidatePath('/settings/inboxes');
  return { ok: true };
}
