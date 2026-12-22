import { requestTokens, VendorError, type RelayProvider, type TokenSet } from '@comms/connect';
import { getRedis } from '@comms/core';
import { and, connectConnections, eq, getDb, type ConnectConnection } from '@comms/db';
import { ApiError, requestJson } from '../builtin/http.js';
import { getOwnApp } from './own-app.js';
import { RelayError, relayRequest } from './relay-client.js';
import { getRelay } from './settings.js';
import { encryptCredentials, getConnection, markDisconnected, readCredentials } from './store.js';
import { PROVIDER_NAME, type Api, type ConnectSettings } from './types.js';

const REFRESH_MARGIN_MS = 5 * 60_000;
const TIMEOUT_MS = 20_000;

export class SignInExpired extends Error {}

/**
 * A live access token. Refresh tokens rotate, so two refreshes at once would
 * leave one side holding a dead one: a lock lets a single worker refresh while
 * the others wait and re-read the row.
 */
export async function accessToken(connection: ConnectConnection, force = false): Promise<string> {
  const usable = (row: ConnectConnection) => {
    const c = readCredentials(row);
    if (!c || !('accessToken' in c)) return null;
    const fresh = (row.tokenExpiresAt?.getTime() ?? 0) - Date.now() > REFRESH_MARGIN_MS;
    return { ...c, fresh };
  };
  const expired = () =>
    new SignInExpired(`${PROVIDER_NAME[connection.provider]} signed Comms out. Connect it again.`);
  const before = usable(connection);
  if (!before) throw expired();
  if (before.fresh && !force) return before.accessToken;

  const redis = getRedis();
  const lock = `comms:connect:refresh:${connection.id}`;
  const deadline = Date.now() + 25_000;
  while (!(await redis.set(lock, '1', 'PX', 30_000, 'NX'))) {
    if (Date.now() > deadline) throw new Error('Another worker is still renewing the sign-in.');
    await new Promise((r) => setTimeout(r, 200));
  }
  try {
    const row = await getConnection(connection.id);
    const current = row && usable(row);
    if (!row || !current) throw expired();
    // Someone else renewed it while we waited.
    if (current.fresh && (!force || current.accessToken !== before.accessToken))
      return current.accessToken;

    let tokens: TokenSet;
    try {
      tokens = await renew(row, current.refreshToken);
    } catch (err) {
      if (
        (err instanceof RelayError || err instanceof VendorError) &&
        err.code === 'invalid_grant'
      ) {
        const gone = expired();
        await markDisconnected(row.id, gone.message);
        throw gone;
      }
      throw err;
    }
    await saveTokens(row.id, tokens);
    return tokens.accessToken;
  } finally {
    await redis.del(lock).catch(() => {});
  }
}

async function renew(row: ConnectConnection, refreshToken: string): Promise<TokenSet> {
  const provider = row.provider as RelayProvider;
  if ((row.settings as ConnectSettings).via === 'app') {
    const app = await getOwnApp(provider);
    if (!app) throw new Error(`Enter your ${PROVIDER_NAME[provider]} app’s keys again.`);
    const grant = { grant_type: 'refresh_token', refresh_token: refreshToken };
    return (await requestTokens(provider, app, grant)).tokens;
  }
  const relay = await getRelay();
  if (!relay) throw new Error('The relay is off, so this sign-in can’t be renewed.');
  return relayRequest<TokenSet>(relay, 'POST', '/v1/oauth/refresh', {
    provider,
    accountId: row.externalAccountId,
    refreshToken,
  });
}

/** For the HubSpot app. Blank when there is no working sign-in, which it reports as "add a key". */
export async function hubspotToken(): Promise<string> {
  const row = await getDb().query.connectConnections.findFirst({
    where: and(
      eq(connectConnections.provider, 'hubspot'),
      eq(connectConnections.status, 'connected'),
    ),
  });
  return row ? accessToken(row).catch(() => '') : '';
}

export async function saveTokens(connectionId: string, tokens: TokenSet): Promise<void> {
  await getDb()
    .update(connectConnections)
    .set({
      credentialsEncrypted: encryptCredentials({
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
      }),
      tokenExpiresAt: new Date(Date.now() + tokens.expiresIn * 1000),
      status: 'connected',
    })
    .where(eq(connectConnections.id, connectionId));
}

export function zendeskBase(s: Pick<ConnectSettings, 'subdomain'>, appId: string): string {
  return `https://${s.subdomain}.zendesk.com/sc/v2/apps/${encodeURIComponent(appId)}`;
}

/** An authenticated client for a connection's own API. */
export function apiFor(connection: ConnectConnection): Api {
  const settings = connection.settings as ConnectSettings;
  const vendor = PROVIDER_NAME[connection.provider];

  const send = async <T>(path: string, init: RequestInit, auth: string): Promise<T> => {
    const base =
      connection.provider === 'gohighlevel'
        ? 'https://services.leadconnectorhq.com'
        : connection.provider === 'hubspot'
          ? 'https://api.hubapi.com'
          : zendeskBase(settings, connection.externalAccountId);
    return requestJson<T>(fetch, `${base}${path}`, {
      vendor,
      signal: AbortSignal.timeout(TIMEOUT_MS),
      ...init,
      headers: {
        authorization: auth,
        accept: 'application/json',
        // FormData sets its own, with the boundary.
        ...(typeof init.body === 'string' ? { 'content-type': 'application/json' } : {}),
        ...(connection.provider === 'gohighlevel' ? { version: 'v3' } : {}),
        ...((init.headers as Record<string, string>) ?? {}),
      },
    });
  };

  return {
    connection,
    settings,
    async json<T>(path: string, init: RequestInit = {}): Promise<T> {
      if (connection.provider === 'zendesk') {
        const c = readCredentials(connection);
        if (!c || !('keyId' in c)) throw new Error('Add the Zendesk API key first.');
        return send<T>(
          path,
          init,
          `Basic ${Buffer.from(`${c.keyId}:${c.keySecret}`).toString('base64')}`,
        );
      }
      const token = await accessToken(connection);
      try {
        return await send<T>(path, init, `Bearer ${token}`);
      } catch (err) {
        if (!(err instanceof ApiError) || err.status !== 401) throw err;
        return send<T>(path, init, `Bearer ${await accessToken(connection, true)}`);
      }
    },
  };
}
