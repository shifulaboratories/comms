import { generateKeyPairSync, sign } from 'node:crypto';
import { expect } from 'vitest';
import { generateInstanceKeys, open, type RelayEvent, type SealedEvent } from '@comms/connect';
import { loadRelayConfig, type RelayConfig } from '../src/config';
import { createRelay } from '../src/relay';
import { MemoryStore, type Store } from '../src/store';

/** A relay with a fake vendor behind it, and helpers that act as an instance and a browser. */
export function setup(over: Partial<RelayConfig> = {}, store: Store = new MemoryStore()) {
  const vendor = generateKeyPairSync('ed25519');
  const config: RelayConfig = {
    ...loadRelayConfig({
      RELAY_PUBLIC_URL: 'https://relay.test',
      GOHIGHLEVEL_CLIENT_ID: 'ghl-id',
      GOHIGHLEVEL_CLIENT_SECRET: 'ghl-secret',
      HUBSPOT_CLIENT_ID: 'hs-id',
      HUBSPOT_CLIENT_SECRET: 'hs-secret',
      HUBSPOT_CHANNEL_ID: '77',
    }),
    goHighLevelKeys: [vendor.publicKey.export({ type: 'spki', format: 'der' }).toString('base64')],
    ...over,
  };
  const ctx = {
    tokenRequests: [] as URLSearchParams[],
    tokenResponse: {
      status: 200,
      body: {
        access_token: 'at',
        refresh_token: 'rt',
        expires_in: 86400,
        locationId: 'loc_1',
      } as Record<string, unknown>,
    },
  };
  const relay = createRelay({
    config,
    store,
    pollMs: 5000,
    fetch: (async (_url: string, init: RequestInit) => {
      ctx.tokenRequests.push(init.body as URLSearchParams);
      return new Response(JSON.stringify(ctx.tokenResponse.body), {
        status: ctx.tokenResponse.status,
      });
    }) as unknown as typeof fetch,
  });
  const call = (path: string, init?: RequestInit) =>
    relay.handle(new Request(new URL(path, 'https://relay.test'), init), '1.2.3.4');

  const tryRegister = (accessCode?: string, publicKey = generateInstanceKeys().publicKey) =>
    call('/v1/instances', { method: 'POST', body: JSON.stringify({ publicKey, accessCode }) });

  async function register() {
    const keys = generateInstanceKeys();
    const res = await tryRegister(undefined, keys.publicKey);
    expect(res.status).toBe(201);
    const { token } = (await res.json()) as { token: string };
    const api = (method: string, path: string, body?: unknown) =>
      call(path, {
        method,
        headers: { authorization: `Bearer ${token}` },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    const sealed = async (wait = 0) =>
      ((await (await api('GET', `/v1/events?wait=${wait}`)).json()) as { events: SealedEvent[] })
        .events;
    const start = async (returnUrl = 'https://comms.example.com/settings/admin?tab=apps') =>
      (await (
        await api('POST', '/v1/oauth/start', { provider: 'gohighlevel', returnUrl })
      ).json()) as { url: string; sessionId: string };
    const confirm = async () => {
      const s = await start();
      const res = await call(s.url, { method: 'POST' });
      expect(res.status).toBe(303);
      return {
        ...s,
        cookie: res.headers.get('set-cookie')!.split(';')[0]!,
        vendorUrl: new URL(res.headers.get('location')!),
      };
    };
    return {
      keys,
      api,
      sealed,
      start,
      confirm,
      async connect() {
        const c = await confirm();
        return call(`/oauth/callback?code=abc&state=${c.sessionId}`, {
          headers: { cookie: c.cookie },
        });
      },
      async events(wait = 0): Promise<RelayEvent[]> {
        return (await sealed(wait)).map(
          (e) => JSON.parse(open(keys, e.id, e.sealed)) as RelayEvent,
        );
      },
      async drain() {
        await api('POST', '/v1/events/ack', { ids: (await sealed()).map((e) => e.id) });
      },
      refresh: (accountId: string) =>
        api('POST', '/v1/oauth/refresh', {
          provider: 'gohighlevel',
          accountId,
          refreshToken: 'rt',
        }),
    };
  }

  return Object.assign(ctx, {
    relay,
    store,
    call,
    register,
    tryRegister,
    ghlWebhook(body: unknown) {
      const raw = JSON.stringify(body);
      return call('/webhooks/hl', {
        method: 'POST',
        body: raw,
        headers: {
          'x-ghl-signature': sign(null, Buffer.from(raw), vendor.privateKey).toString('base64'),
        },
      });
    },
  });
}

/** The whole happy path; run against the in-memory store and against Postgres. */
export async function runRelayFlow(r: ReturnType<typeof setup>) {
  const me = await r.register();
  const { sessionId, cookie, vendorUrl } = await me.confirm();
  expect(vendorUrl.searchParams.get('state')).toBe(sessionId);
  expect(vendorUrl.searchParams.get('redirect_uri')).toBe('https://relay.test/oauth/callback');

  const done = await r.call(`/oauth/callback?code=abc&state=${sessionId}`, { headers: { cookie } });
  expect(done.headers.get('location')).toBe(
    'https://comms.example.com/settings/admin?tab=apps&connect=ok&provider=gohighlevel',
  );
  expect(r.tokenRequests[0]!.get('client_secret')).toBe('ghl-secret');

  // What waits at the relay is ciphertext.
  expect(JSON.stringify(await me.sealed())).not.toContain('loc_1');
  const [connected] = await me.events();
  expect(connected).toMatchObject({
    type: 'oauth.connected',
    sessionId,
    accountId: 'loc_1',
    tokens: { accessToken: 'at', refreshToken: 'rt', expiresIn: 86400 },
  });
  await me.drain();
  expect(await me.events()).toEqual([]);

  const sms = { type: 'SMS', locationId: 'loc_1', messageId: 'm1', message: 'hi', phone: '+1555' };
  expect(await (await r.ghlWebhook(sms)).json()).toEqual({ ok: true, routed: true });
  expect(await (await r.ghlWebhook({ ...sms, locationId: 'x' })).json()).toEqual({
    ok: true,
    routed: false,
  });
  expect(await me.events()).toMatchObject([{ type: 'webhook', accountId: 'loc_1', body: sms }]);
  await me.drain();

  expect((await me.refresh('loc_1')).status).toBe(200);
  expect((await me.refresh('loc_2')).status).toBe(400);

  await r.ghlWebhook({ type: 'UNINSTALL', locationId: 'loc_1' });
  expect(await me.events()).toMatchObject([{ type: 'account.revoked', reason: 'uninstalled' }]);
  expect(await (await r.ghlWebhook(sms)).json()).toMatchObject({ routed: false });

  expect((await me.api('DELETE', '/v1/me')).status).toBe(200);
  expect((await me.api('GET', '/v1/me')).status).toBe(401);
}
