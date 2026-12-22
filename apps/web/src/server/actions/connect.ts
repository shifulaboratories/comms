'use server';

import { revalidatePath } from 'next/cache';
import { asc, auditLogs, inboxes } from '@comms/db';
import {
  callbackUrl,
  createHubSpotChannel,
  createZendesk,
  enableRelay,
  getConnection,
  getOwnApp,
  getRelay,
  listConnections,
  listHubSpotInboxes,
  relayRequest,
  removeConnection,
  removeOwnApp,
  saveOwnApp,
  saveZendesk,
  setUpHubSpotChannel,
  startSignIn,
  turnOffRelay,
  updateConnection,
  VENDORS,
  type ConnectionView,
  type RelayProvider,
} from '@comms/plugins';
import { db } from '@/server/db';
import { describePublicUrl, publicBaseUrl } from '@/server/public-url';
import {
  assertMayMessageCustomers,
  requirePermission,
  requirePermissionForRead,
} from '@/lib/session';
import type { ActionResult } from '@/server/actions/apps';

/**
 * Outside inboxes (GoHighLevel, HubSpot, Zendesk), the developer apps they sign
 * in with, and the optional relay for a Comms with no public address. Nothing
 * is contacted until an admin connects it.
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

export interface OwnAppView {
  clientId: string;
  /** HubSpot: its inbox channel exists, and posts to the address we have now. */
  channel: 'none' | 'moved' | 'ready';
}

export interface ConnectState {
  /** This Comms's own developer apps. */
  apps: Record<RelayProvider, OwnAppView | null>;
  /** What to enter when making one. */
  setup: {
    redirectUrl: string;
    goHighLevelWebhookUrl: string;
    goHighLevelScopes: string;
    /** HubSpot's `app-hsmeta.json`, filled in. */
    hubSpotConfig: string;
  };
  relayUrl: string | null;
  /** Pre-filled, never used without an admin's say-so. */
  suggestedRelayUrl: string;
  /** What the relay can sign in to; null when it could not be asked. */
  offers: string[] | null;
  connections: ConnectionView[];
  inboxes: { id: string; name: string }[];
  /** Where they can reach this Comms directly. */
  publicUrl: string;
}

/** The file HubSpot's command line tool uploads to make the app. */
function hubSpotConfig(base: string): string {
  const { scopes, optionalScopes } = VENDORS.hubspot;
  return JSON.stringify(
    {
      uid: 'comms_app',
      type: 'app',
      config: {
        name: 'Comms',
        description: 'Text customers over iMessage from your own Comms.',
        distribution: 'private',
        auth: {
          type: 'oauth',
          redirectUrls: [callbackUrl(base)],
          requiredScopes: scopes,
          optionalScopes,
          conditionallyRequiredScopes: [],
        },
      },
    },
    null,
    2,
  );
}

async function ownAppView(p: RelayProvider, base: string): Promise<OwnAppView | null> {
  const app = await getOwnApp(p);
  if (!app) return null;
  const channel = !app.channelId ? 'none' : app.channelBase === base ? 'ready' : 'moved';
  return { clientId: app.clientId, channel };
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
  const [gohighlevel, hubspot] = await Promise.all([
    ownAppView('gohighlevel', publicUrl),
    ownAppView('hubspot', publicUrl),
  ]);
  return {
    apps: { gohighlevel, hubspot },
    setup: {
      redirectUrl: callbackUrl(publicUrl),
      goHighLevelWebhookUrl: `${publicUrl}/api/connect/hl`,
      goHighLevelScopes: VENDORS.gohighlevel.scopes.join(' '),
      hubSpotConfig: hubSpotConfig(publicUrl),
    },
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
    if (await getRelay()) return { ok: false, error: 'A relay is already on.' };
    const res = await enableRelay({ url, accessCode });
    return res.ok ? { ok: true } : res;
  });
}

export async function turnOffConnect(): Promise<ActionResult> {
  return run('connect.disable', null, async () => {
    await turnOffRelay();
    return { ok: true };
  });
}

export async function saveVendorApp(
  provider: RelayProvider,
  input: { clientId: string; clientSecret: string },
): Promise<ActionResult> {
  return run('connect.app.save', provider, () => saveOwnApp(provider, input));
}

export async function removeVendorApp(provider: RelayProvider): Promise<ActionResult> {
  return run('connect.app.remove', provider, async () => {
    await removeOwnApp(provider);
    return { ok: true };
  });
}

/** The developer API key is used for this one call and not kept. */
export async function registerHubSpotChannel(input: {
  appId: string;
  developerKey: string;
}): Promise<ActionResult> {
  return run('connect.app.channel', 'hubspot', async () =>
    setUpHubSpotChannel(input, await publicBaseUrl()),
  );
}

/** Returns where to send the browser. */
export async function connectAccount(
  provider: RelayProvider,
): Promise<ActionResult<{ url: string }>> {
  return run<{ url: string }>('connect.start', provider, async (userId) => {
    const base = await publicBaseUrl();
    const { detected } = await describePublicUrl();
    // The sign-in returns to the public address, where this browser may not be signed in.
    if (detected && detected !== base && (await getOwnApp(provider)))
      return { ok: false, error: `Open Comms at ${base} and connect from there.` };
    return { ok: true, url: await startSignIn(provider, base, userId) };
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
