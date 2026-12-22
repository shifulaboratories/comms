'use server';

import { revalidatePath } from 'next/cache';
import { asc, auditLogs, inboxes } from '@comms/db';
import {
  createHubSpotChannel,
  createZendesk,
  disableRelay,
  enableRelay,
  getConnection,
  getRelay,
  listConnections,
  listHubSpotInboxes,
  markDisconnected,
  relayRequest,
  removeConnection,
  saveZendesk,
  startSignIn,
  updateConnection,
  type ConnectionView,
} from '@comms/plugins';
import { db } from '@/server/db';
import { publicBaseUrl } from '@/server/public-url';
import {
  assertMayMessageCustomers,
  requirePermission,
  requirePermissionForRead,
} from '@/lib/session';
import type { ActionResult } from '@/server/actions/apps';

/**
 * Outside inboxes (GoHighLevel, HubSpot, Zendesk) and the optional relay some
 * of them need. Nothing is contacted until an admin connects it.
 */

async function run<T extends object>(
  action: string,
  id: string | null,
  fn: (userId: string) => Promise<ActionResult<T>>,
): Promise<ActionResult<T>> {
  const me = await requirePermission('system.admin');
  try {
    const res = await fn(me.id);
    if (res.ok) {
      await db
        .insert(auditLogs)
        .values({ actorUserId: me.id, action, entityType: 'connection', entityId: id })
        .catch(() => {});
      revalidatePath('/settings/admin');
    }
    return res;
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

export interface ConnectState {
  relayUrl: string | null;
  /** Pre-filled, never used without an admin's say-so. */
  suggestedRelayUrl: string;
  /** What the relay can sign in to; null when it could not be asked. */
  offers: string[] | null;
  connections: ConnectionView[];
  inboxes: { id: string; name: string }[];
  /** Where Zendesk can reach this Comms directly. */
  publicUrl: string;
}

export async function getConnectState(): Promise<ConnectState> {
  await requirePermissionForRead('system.admin');
  const relay = await getRelay();
  const [connections, inboxRows, publicUrl, info] = await Promise.all([
    listConnections(),
    db.select({ id: inboxes.id, name: inboxes.name }).from(inboxes).orderBy(asc(inboxes.createdAt)),
    publicBaseUrl(),
    relay
      ? relayRequest<{ providers: { id: string }[] }>(relay, 'GET', '/v1/me', undefined, {
          timeoutMs: 5000,
        }).catch(() => null)
      : null,
  ]);
  return {
    relayUrl: relay?.url ?? null,
    suggestedRelayUrl: process.env.COMMS_CONNECT_URL ?? '',
    offers: relay ? (info?.providers.map((p) => p.id) ?? null) : [],
    connections,
    inboxes: inboxRows,
    publicUrl,
  };
}

export async function turnOnConnect(url: string, accessCode: string): Promise<ActionResult> {
  return run('connect.enable', null, async () => {
    if (await getRelay()) return { ok: false, error: 'Comms Connect is already on.' };
    const res = await enableRelay({ url, accessCode });
    return res.ok ? { ok: true } : res;
  });
}

export async function turnOffConnect(): Promise<ActionResult> {
  return run('connect.disable', null, async () => {
    // These sign-ins can't be renewed, or hear anything, without the relay.
    for (const c of await listConnections())
      if (c.provider !== 'zendesk' || c.hookUrl)
        await markDisconnected(c.id, 'Comms Connect was turned off.');
    await disableRelay();
    return { ok: true };
  });
}

/** Returns where to send the browser. */
export async function connectAccount(
  provider: 'gohighlevel' | 'hubspot',
): Promise<ActionResult<{ url: string }>> {
  return run('connect.start', provider, async (userId) => {
    const back = `${await publicBaseUrl()}/settings/admin?tab=apps`;
    return { ok: true, url: await startSignIn(provider, back, userId) };
  });
}

export async function addZendesk(): Promise<ActionResult<{ id: string }>> {
  return run('connect.start', 'zendesk', async (userId) => ({
    ok: true,
    id: (await createZendesk(userId)).id,
  }));
}

export async function saveZendeskKeys(
  id: string,
  input: Parameters<typeof saveZendesk>[1],
): Promise<ActionResult> {
  return run('connect.configure', id, () => saveZendesk(id, input));
}

export async function saveConnection(
  id: string,
  input: Parameters<typeof updateConnection>[1],
): Promise<ActionResult> {
  return run('connect.configure', id, async () => {
    // Switching one on, or loosening its limits, lets another system text customers.
    if (input.enabled || input.limits) assertMayMessageCustomers();
    return updateConnection(id, input);
  });
}

export async function disconnectAccount(id: string): Promise<ActionResult> {
  return run('connect.remove', id, async () => {
    if (!(await getConnection(id))) return { ok: false, error: 'No such connection.' };
    await removeConnection(id);
    return { ok: true };
  });
}

export async function hubSpotInboxes(
  id: string,
): Promise<ActionResult<{ inboxes: { id: string; name: string }[] }>> {
  await requirePermissionForRead('system.admin');
  try {
    return { ok: true, inboxes: await listHubSpotInboxes(id) };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

export async function addHubSpotChannel(
  id: string,
  hubspotInboxId: string,
  address: string,
): Promise<ActionResult> {
  return run('connect.configure', id, () =>
    createHubSpotChannel(id, hubspotInboxId, address.trim()),
  );
}
