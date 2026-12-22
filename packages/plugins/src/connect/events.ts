import { safeEqual, type RelayEvent } from '@comms/connect';
import { enqueueIntegration, getRedis, logger } from '@comms/core';
import { connectConnections, eq, getDb, sql, type ConnectConnection } from '@comms/db';
import { acceptExternal } from './accept.js';
import { apiFor, saveTokens } from './api.js';
import { CHANNELS, deliveryIdentifier } from './providers/hubspot.js';
import { ADAPTERS } from './providers/index.js';
import { ackEvents, collectEvents, relayRequest } from './relay-client.js';
import { getRelay, type Relay } from './settings.js';
import {
  encryptCredentials,
  findConnection,
  getConnection,
  markDisconnected,
  readCredentials,
  recordConnectError,
  refreshConnectFlag,
  syncHubSpotApp,
} from './store.js';
import {
  PROVIDER_NAME,
  type ConnectProvider,
  type ConnectSettings,
  type ExternalMessage,
} from './types.js';

const log = logger.child({ module: 'connect' });

const sessionKey = (id: string) => `comms:connect:session:${id}`;

// ---- Signing in ------------------------------------------------------------------

/** Where to send the admin's browser to approve an account. */
export async function startSignIn(
  provider: Exclude<ConnectProvider, 'zendesk'>,
  returnUrl: string,
  userId: string,
): Promise<string> {
  const relay = await getRelay();
  if (!relay) throw new Error('Turn on Comms Connect first.');
  const { sessionId, url } = await relayRequest<{ sessionId: string; url: string }>(
    relay,
    'POST',
    '/v1/oauth/start',
    { provider, returnUrl },
  );
  await getRedis().set(sessionKey(sessionId), JSON.stringify({ userId }), 'EX', 20 * 60);
  return url;
}

async function signedIn(e: Extract<RelayEvent, { type: 'oauth.connected' }>): Promise<void> {
  // Only a sign-in an admin here started may add an account.
  const raw = await getRedis().getdel(sessionKey(e.sessionId));
  if (!raw) return log.warn({ provider: e.provider }, 'ignored a sign-in nobody here started');
  const { userId } = JSON.parse(raw) as { userId: string };
  const db = getDb();
  let row = await findConnection(e.provider, e.accountId);
  if (!row) {
    const inbox = await db.query.inboxes.findFirst({
      orderBy: (i, { desc }) => [desc(i.isDefault)],
    });
    [row] = (await db
      .insert(connectConnections)
      .values({
        provider: e.provider,
        externalAccountId: e.accountId,
        label: `${PROVIDER_NAME[e.provider]} ${e.accountId}`,
        inboxId: inbox?.id ?? null,
        createdBy: userId,
      })
      .returning()) as [ConnectConnection];
  }
  await saveTokens(row.id, e.tokens);
  await recordConnectError(row.id, null);
  await refreshConnectFlag();
  if (e.provider === 'hubspot') await syncHubSpotApp(userId);

  // A readable name is nice to have; the account works without it.
  try {
    const api = apiFor((await getConnection(row.id))!);
    const label =
      e.provider === 'gohighlevel'
        ? (
            await api.json<{ location?: { name?: string } }>(
              `/locations/${encodeURIComponent(e.accountId)}`,
            )
          ).location?.name
        : (await api.json<{ uiDomain?: string; companyName?: string }>('/account-info/v3/details'))
            .companyName;
    if (label)
      await db.update(connectConnections).set({ label }).where(eq(connectConnections.id, row.id));
  } catch (err) {
    log.info({ err: (err as Error).message }, 'could not read the account name');
  }
}

async function revoked(e: Extract<RelayEvent, { type: 'account.revoked' }>): Promise<void> {
  const row = await findConnection(e.provider, e.accountId);
  if (!row) return;
  await markDisconnected(
    row.id,
    e.reason === 'replaced'
      ? 'This account was connected to another Comms, which now receives its messages.'
      : `Comms was uninstalled in ${PROVIDER_NAME[e.provider]}.`,
  );
  if (e.provider === 'hubspot') await syncHubSpotApp();
}

// ---- Collecting --------------------------------------------------------------------

/**
 * Collect once from the relay. Tokens are saved here, not queued, so they are
 * never written to Redis. An event is acknowledged only once it is safe with
 * us; its id is the job id, so collecting it twice queues it once.
 */
export async function collectOnce(
  relay: Relay,
  waitSeconds: number,
  signal?: AbortSignal,
): Promise<number> {
  const { events, unreadable } = await collectEvents(relay, waitSeconds, signal);
  if (unreadable.length)
    log.warn({ n: unreadable.length }, 'dropped events sealed for another key');
  const done = [...unreadable];
  try {
    for (const e of events) {
      if (e.type === 'oauth.connected') await signedIn(e);
      else if (e.type === 'account.revoked') await revoked(e);
      else await queueEvent(e, e.id);
      done.push(e.id);
    }
  } finally {
    await ackEvents(relay, done);
  }
  return events.length;
}

/** The two kinds of event that carry messages. */
type Incoming =
  | { type: 'webhook'; provider: ConnectProvider; accountId: string; body: unknown }
  | { type: 'hook'; hookId?: string; connectionId?: string; body: string; apiKey: string };

async function queueEvent(e: RelayEvent, id: string): Promise<void> {
  let event: Incoming | null = null;
  if (e.type === 'webhook')
    event = { type: 'webhook', provider: e.provider, accountId: e.accountId, body: e.body };
  if (e.type === 'hook')
    event = {
      type: 'hook',
      hookId: e.hookId,
      body: e.body,
      apiKey: e.headers['x-api-key'] ?? '',
    };
  if (event) await enqueueEvent(event, `connect-${id}`);
}

async function enqueueEvent(event: Incoming, jobId?: string): Promise<void> {
  await enqueueIntegration(
    { type: 'connectEvent', event },
    { jobId, attempts: 6, backoff: { type: 'exponential', delay: 3000 } },
  );
}

/** A webhook Zendesk sent straight to us. False when its key is wrong. */
export async function receiveZendesk(
  connectionId: string,
  apiKey: string | null,
  body: string,
): Promise<boolean> {
  const row = await getConnection(connectionId);
  if (!row || row.provider !== 'zendesk' || !keyMatches(row, apiKey ?? '')) return false;
  await enqueueEvent({ type: 'hook', connectionId, body, apiKey: apiKey! });
  return true;
}

function keyMatches(row: ConnectConnection, apiKey: string): boolean {
  const c = readCredentials(row);
  return Boolean(
    c && 'webhookSecret' in c && c.webhookSecret && safeEqual(c.webhookSecret, apiKey),
  );
}

/** Worker: act on one queued event. */
export async function handleEvent(raw: unknown): Promise<string> {
  const e = raw as Incoming;
  let row: ConnectConnection | null = null;
  let body: unknown;
  if (e.type === 'webhook') {
    row = await findConnection(e.provider, e.accountId);
    body = e.body;
  } else {
    row = e.connectionId
      ? await getConnection(e.connectionId)
      : ((await getDb().query.connectConnections.findFirst({
          where: sql`${connectConnections.settings} ->> 'hookId' = ${e.hookId ?? ''}`,
        })) ?? null);
    // Anyone who learns the URL can post to it; only Zendesk knows the key.
    if (row && !keyMatches(row, e.apiKey)) return 'wrong key';
    try {
      body = JSON.parse(e.body);
    } catch {
      return 'not json';
    }
  }
  if (!row) return 'unknown account';

  if (row.provider === 'hubspot' && (await channelRemoved(row, body))) return 'channel removed';
  const found: ExternalMessage[] = ADAPTERS[row.provider].parse(
    body,
    row.settings as ConnectSettings,
  );
  const results: string[] = [];
  for (const m of found) results.push(await acceptExternal(row, m));
  return results.join(', ') || 'ignored';
}

async function channelRemoved(row: ConnectConnection, body: unknown): Promise<boolean> {
  const b = body as { type?: string; channelAccountId?: unknown } | null;
  const { channelAccountId, ...settings } = row.settings as ConnectSettings;
  if (b?.type !== 'CHANNEL_ACCOUNT_PURGED' || !channelAccountId) return false;
  if (String(b.channelAccountId) !== channelAccountId) return false;
  await getDb()
    .update(connectConnections)
    .set({
      enabled: false,
      settings,
      lastError: 'The Comms channel was removed in HubSpot.',
      lastErrorAt: new Date(),
    })
    .where(eq(connectConnections.id, row.id));
  await refreshConnectFlag();
  return true;
}

// ---- Finishing a connection ----------------------------------------------------------

export async function saveZendesk(
  id: string,
  input: {
    subdomain: string;
    appId: string;
    keyId: string;
    keySecret: string;
    webhookSecret: string;
  },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const row = await getConnection(id);
  if (row?.provider !== 'zendesk') return { ok: false, error: 'No such connection.' };
  const subdomain = input.subdomain
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\.zendesk\.com.*$/, '');
  if (!/^[a-z0-9][a-z0-9-]*$/.test(subdomain))
    return { ok: false, error: 'Enter your Zendesk subdomain, the part before .zendesk.com.' };
  const old = readCredentials(row);
  const prev = old && 'keyId' in old ? old : null;
  // Blank means "keep what's stored": the browser never sees the old value.
  const credentials = {
    keyId: input.keyId.trim() || prev?.keyId || '',
    keySecret: input.keySecret.trim() || prev?.keySecret || '',
    webhookSecret: input.webhookSecret.trim() || prev?.webhookSecret || '',
  };
  const appId = input.appId.trim();
  if (!appId || Object.values(credentials).some((v) => !v))
    return { ok: false, error: 'Fill in the app ID, key ID, secret key and shared secret.' };
  const other = await findConnection('zendesk', appId);
  if (other && other.id !== id)
    return { ok: false, error: 'That Zendesk app is already connected.' };

  const next: ConnectConnection = {
    ...row,
    externalAccountId: appId,
    credentialsEncrypted: encryptCredentials(credentials),
    settings: { ...row.settings, subdomain },
  };
  try {
    await apiFor(next).json('');
  } catch (err) {
    return { ok: false, error: `Zendesk didn’t accept that. ${(err as Error).message}` };
  }
  await getDb()
    .update(connectConnections)
    .set({
      externalAccountId: next.externalAccountId,
      credentialsEncrypted: next.credentialsEncrypted,
      settings: next.settings,
      label: `${subdomain}.zendesk.com`,
      lastError: null,
      lastErrorAt: null,
    })
    .where(eq(connectConnections.id, id));
  return { ok: true };
}

export async function listHubSpotInboxes(id: string): Promise<{ id: string; name: string }[]> {
  const row = await getConnection(id);
  if (row?.provider !== 'hubspot') return [];
  const res = await apiFor(row).json<{ results: { id: string; name: string }[] }>(
    '/conversations/v3/conversations/inboxes',
  );
  return res.results.map((i) => ({ id: String(i.id), name: i.name }));
}

/** Add Comms as a channel of one of the portal's inboxes. */
export async function createHubSpotChannel(
  id: string,
  hubspotInboxId: string,
  address: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const row = await getConnection(id);
  if (row?.provider !== 'hubspot') return { ok: false, error: 'No such connection.' };
  const relay = await getRelay();
  if (!relay) return { ok: false, error: 'Turn on Comms Connect first.' };
  const info = await relayRequest<{ providers: { id: string; channelId?: string }[] }>(
    relay,
    'GET',
    '/v1/me',
  );
  const channelId = info.providers.find((p) => p.id === 'hubspot')?.channelId;
  if (!channelId)
    return { ok: false, error: 'This relay has no HubSpot channel set up. Ask whoever runs it.' };
  const account = await apiFor(row).json<{ id: string | number }>(
    `${CHANNELS}/${channelId}/channel-accounts`,
    {
      method: 'POST',
      body: JSON.stringify({
        inboxId: hubspotInboxId,
        name: `Comms (${address})`,
        deliveryIdentifier: deliveryIdentifier(address),
        authorized: true,
      }),
    },
  );
  await getDb()
    .update(connectConnections)
    .set({
      settings: {
        ...row.settings,
        channelId,
        channelAccountId: String(account.id),
        channelAddress: address,
      },
    })
    .where(eq(connectConnections.id, id));
  return { ok: true };
}
