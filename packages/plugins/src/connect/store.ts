import {
  decryptSecret,
  encryptSecret,
  loadConfig,
  randomToken,
  setConnectActive,
} from '@comms/core';
import {
  and,
  connectConnections,
  connectMessages,
  desc,
  eq,
  getDb,
  gte,
  inboxes,
  isNotNull,
  pluginInstallations,
  sql,
  type ConnectConnection,
} from '@comms/db';
import { installPlugin, setPluginEnabled } from '../store.js';
import { relayRequest } from './relay-client.js';
import { disableRelay, getRelay } from './settings.js';
import {
  DEFAULT_LIMITS,
  PROVIDER_NAME,
  type ConnectProvider,
  type ConnectSettings,
  type Credentials,
} from './types.js';

export function encryptCredentials(c: Credentials): string {
  return encryptSecret(JSON.stringify(c), loadConfig().appSecret);
}

export function readCredentials(
  row: Pick<ConnectConnection, 'credentialsEncrypted'>,
): Credentials | null {
  if (!row.credentialsEncrypted) return null;
  try {
    return JSON.parse(
      decryptSecret(row.credentialsEncrypted, loadConfig().appSecret),
    ) as Credentials;
  } catch {
    return null;
  }
}

export async function getConnection(id: string): Promise<ConnectConnection | null> {
  const [row] = await getDb()
    .select()
    .from(connectConnections)
    .where(eq(connectConnections.id, id))
    .limit(1);
  return row ?? null;
}

export async function findConnection(
  provider: ConnectProvider,
  accountId: string,
): Promise<ConnectConnection | null> {
  const [row] = await getDb()
    .select()
    .from(connectConnections)
    .where(
      and(
        eq(connectConnections.provider, provider),
        eq(connectConnections.externalAccountId, accountId),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function enabledConnections(): Promise<ConnectConnection[]> {
  return getDb()
    .select()
    .from(connectConnections)
    .where(and(eq(connectConnections.enabled, true), eq(connectConnections.status, 'connected')));
}

/** Arms (or disarms) the event bus. Called on every change and on a timer, in case Redis was flushed. */
export async function refreshConnectFlag(): Promise<boolean> {
  const active = (await enabledConnections()).length > 0;
  // Redis down? The next refresh fixes it.
  await setConnectActive(active).catch(() => {});
  return active;
}

export async function recordConnectError(id: string, error: string | null): Promise<void> {
  await getDb()
    .update(connectConnections)
    .set({ lastError: error?.slice(0, 500) ?? null, lastErrorAt: error ? new Date() : null })
    .where(eq(connectConnections.id, id));
}

export async function markDisconnected(id: string, reason: string): Promise<void> {
  await getDb()
    .update(connectConnections)
    .set({
      status: 'disconnected',
      credentialsEncrypted: null,
      tokenExpiresAt: null,
      lastError: reason,
      lastErrorAt: new Date(),
    })
    .where(eq(connectConnections.id, id));
  await refreshConnectFlag();
}

// ---- Admin -----------------------------------------------------------------

export interface ConnectionView {
  id: string;
  provider: ConnectProvider;
  providerName: string;
  accountId: string;
  label: string;
  inboxId: string | null;
  enabled: boolean;
  status: 'connected' | 'disconnected';
  /** Zendesk: false until its API key is saved. HubSpot: false until its channel exists. */
  ready: boolean;
  lastError: string | null;
  lastErrorAt: string | null;
  limits: typeof DEFAULT_LIMITS;
  createContacts: boolean;
  sendBotReplies: boolean;
  subdomain: string | null;
  /** Signed in through this Comms's own developer app, not a relay's. */
  ownApp: boolean;
  /** Where Zendesk should post, when the relay forwards for us. */
  hookUrl: string | null;
  /** Messages it asked for that were refused lately, newest first. */
  refused: { at: string; error: string }[];
}

export function isReady(row: ConnectConnection): boolean {
  if (row.status !== 'connected' || !row.credentialsEncrypted) return false;
  return row.provider !== 'hubspot' || Boolean((row.settings as ConnectSettings).channelAccountId);
}

export async function listConnections(): Promise<ConnectionView[]> {
  const db = getDb();
  const rows = await db.select().from(connectConnections).orderBy(connectConnections.createdAt);
  return Promise.all(
    rows.map(async (r) => {
      const s = r.settings as ConnectSettings;
      const refused = await db
        .select({ at: connectMessages.createdAt, error: connectMessages.error })
        .from(connectMessages)
        .where(
          and(
            eq(connectMessages.connectionId, r.id),
            eq(connectMessages.direction, 'in'),
            isNotNull(connectMessages.error),
            gte(connectMessages.createdAt, sql`now() - interval '7 days'`),
          ),
        )
        .orderBy(desc(connectMessages.createdAt))
        .limit(5);
      return {
        id: r.id,
        provider: r.provider,
        providerName: PROVIDER_NAME[r.provider],
        accountId: r.externalAccountId,
        label: r.label,
        inboxId: r.inboxId,
        enabled: r.enabled,
        status: r.status,
        ready: isReady(r),
        lastError: r.lastError,
        lastErrorAt: r.lastErrorAt?.toISOString() ?? null,
        limits: limitsOf(s),
        createContacts: s.createContacts !== false,
        sendBotReplies: s.sendBotReplies === true,
        subdomain: s.subdomain ?? null,
        ownApp: s.via === 'app',
        hookUrl: s.hookUrl ?? null,
        refused: refused.map((x) => ({ at: x.at.toISOString(), error: x.error! })),
      };
    }),
  );
}

export function limitsOf(s: ConnectSettings): typeof DEFAULT_LIMITS {
  return {
    newContactsPerDay: s.newContactsPerDay ?? DEFAULT_LIMITS.newContactsPerDay,
    minReplyRate: s.minReplyRate ?? DEFAULT_LIMITS.minReplyRate,
    maxUnanswered: s.maxUnanswered ?? DEFAULT_LIMITS.maxUnanswered,
  };
}

export async function updateConnection(
  id: string,
  input: {
    inboxId?: string;
    enabled?: boolean;
    limits?: Partial<typeof DEFAULT_LIMITS>;
    createContacts?: boolean;
    sendBotReplies?: boolean;
  },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const row = await getConnection(id);
  if (!row) return { ok: false, error: 'No such connection.' };
  const settings: ConnectSettings = { ...(row.settings as ConnectSettings) };
  const ranges = { newContactsPerDay: 1000, minReplyRate: 100, maxUnanswered: 20 } as const;
  for (const k of Object.keys(ranges) as (keyof typeof ranges)[]) {
    const v = input.limits?.[k];
    if (v === undefined) continue;
    const min = k === 'maxUnanswered' ? 1 : 0;
    if (!Number.isInteger(v) || v < min || v > ranges[k])
      return { ok: false, error: `Limits must be whole numbers from ${min} to ${ranges[k]}.` };
    settings[k] = v;
  }
  if (input.createContacts !== undefined) settings.createContacts = input.createContacts;
  if (input.sendBotReplies !== undefined) settings.sendBotReplies = input.sendBotReplies;

  const inboxId = input.inboxId ?? row.inboxId;
  if (input.inboxId) {
    const inbox = await getDb().query.inboxes.findFirst({ where: eq(inboxes.id, input.inboxId) });
    if (!inbox) return { ok: false, error: 'No such inbox.' };
  }
  const enabled = input.enabled ?? row.enabled;
  if (input.enabled) {
    if (!isReady(row))
      return { ok: false, error: `Finish connecting ${PROVIDER_NAME[row.provider]} first.` };
    if (!inboxId) return { ok: false, error: 'Choose which inbox it should use first.' };
  }
  await getDb()
    .update(connectConnections)
    .set({
      settings: settings as Record<string, unknown>,
      inboxId,
      enabled,
      ...(enabled && !row.enabled ? { activatedAt: new Date() } : {}),
    })
    .where(eq(connectConnections.id, id));
  await refreshConnectFlag();
  return { ok: true };
}

export async function removeConnection(id: string): Promise<void> {
  const row = await getConnection(id);
  if (!row) return;
  const { hookId, via } = row.settings as ConnectSettings;
  const relay = via === 'app' ? null : await getRelay();
  if (relay) {
    const path =
      row.provider === 'zendesk'
        ? hookId && `/v1/hooks/${hookId}`
        : `/v1/accounts/${row.provider}/${encodeURIComponent(row.externalAccountId)}`;
    if (path) await relayRequest(relay, 'DELETE', path).catch(() => {});
  }
  await getDb().delete(connectConnections).where(eq(connectConnections.id, id));
  await refreshConnectFlag();
  if (row.provider === 'hubspot') await syncHubSpotApp();
}

/**
 * Stop using the relay. Accounts signed in through it can't be renewed, so
 * they are signed out; Zendesk keeps its own keys and only needs a new
 * webhook address.
 */
export async function turnOffRelay(): Promise<void> {
  const rows = await getDb().select().from(connectConnections);
  for (const r of rows) {
    if ((r.settings as ConnectSettings).via === 'app') continue;
    if (r.provider !== 'zendesk') {
      await markDisconnected(r.id, 'The relay it signed in through was turned off.');
      continue;
    }
    const { hookId, hookUrl: _url, ...settings } = r.settings as ConnectSettings;
    if (!hookId) continue;
    await getDb()
      .update(connectConnections)
      .set({
        settings,
        lastError:
          'The relay was turned off. Replace the webhook address in Zendesk with the one shown here.',
        lastErrorAt: new Date(),
      })
      .where(eq(connectConnections.id, r.id));
  }
  await disableRelay();
  await syncHubSpotApp();
}

// ---- HubSpot app sign-in ------------------------------------------------------

/**
 * Stands in for a service key in the HubSpot app's settings when an admin
 * signed in instead. `loadInstallation` swaps it for a live
 * token, so the app itself needs no second way of authenticating, and pasting
 * a key over it switches back to key mode.
 */
export const HUBSPOT_SIGN_IN = 'comms-connect';

/** Turn the HubSpot app on after a sign-in, and off when that sign-in is removed. */
export async function syncHubSpotApp(userId: string | null = null): Promise<void> {
  const db = getDb();
  const [app] = await db
    .select()
    .from(pluginInstallations)
    .where(eq(pluginInstallations.pluginId, 'hubspot'))
    .limit(1);
  const [conn] = await db
    .select({ id: connectConnections.id })
    .from(connectConnections)
    .where(
      and(eq(connectConnections.provider, 'hubspot'), eq(connectConnections.status, 'connected')),
    )
    .limit(1);
  if (conn && !app) {
    await installPlugin(
      { pluginId: 'hubspot', settings: { accessToken: HUBSPOT_SIGN_IN } },
      userId,
    );
    return;
  }
  if (!app?.secretsEncrypted) return;
  const secrets = JSON.parse(decryptSecret(app.secretsEncrypted, loadConfig().appSecret)) as Record<
    string,
    string
  >;
  if (secrets.accessToken === HUBSPOT_SIGN_IN && app.enabled !== Boolean(conn))
    await setPluginEnabled(app.id, Boolean(conn));
}

// ---- Zendesk (its own keys, no shared app) --------------------------------------

/**
 * Zendesk needs our webhook address before it hands out keys, so the
 * connection is created first and its keys are saved afterwards.
 */
export async function createZendesk(userId: string | null): Promise<ConnectConnection> {
  const relay = await getRelay();
  const hook = relay
    ? await relayRequest<{ hookId: string; url: string }>(relay, 'POST', '/v1/hooks').catch(
        () => null,
      )
    : null;
  const inbox = await getDb().query.inboxes.findFirst({
    orderBy: (i, { desc: d }) => [d(i.isDefault)],
  });
  const [row] = await getDb()
    .insert(connectConnections)
    .values({
      provider: 'zendesk',
      externalAccountId: `pending-${randomToken(9)}`,
      label: 'Zendesk',
      inboxId: inbox?.id ?? null,
      settings: hook ? { hookId: hook.hookId, hookUrl: hook.url } : {},
      createdBy: userId,
    })
    .returning();
  return row!;
}
