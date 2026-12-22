import { createHmac, generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { runRelayFlow, setup } from './support';

describe('relay', () => {
  it('connects an account and delivers its webhooks, sealed', async () => {
    await runRelayFlow(setup());
  });

  it('refuses a callback from a browser that never pressed Continue', async () => {
    const r = setup();
    const me = await r.register();
    const { url, sessionId } = await me.start();
    // The attacker continues in their own browser and forwards the vendor link.
    await r.call(url, { method: 'POST' });
    const res = await r.call(`/oauth/callback?code=abc&state=${sessionId}`);
    expect(res.status).toBe(400);
    expect(await me.events()).toEqual([]);
    expect(r.tokenRequests).toHaveLength(0);
  });

  it('names the Comms that will get access, escaped, and cannot be framed', async () => {
    const r = setup();
    const me = await r.register();
    const { url } = await me.start('http://192.168.1.20:3000/settings/admin');
    const res = await r.call(url);
    expect(await res.text()).toContain('192.168.1.20:3000');
    expect(res.headers.get('x-frame-options')).toBe('DENY');
  });

  it('works once per session', async () => {
    const r = setup();
    const me = await r.register();
    const { sessionId, cookie } = await me.confirm();
    const go = () => r.call(`/oauth/callback?code=abc&state=${sessionId}`, { headers: { cookie } });
    expect((await go()).status).toBe(303);
    expect((await go()).status).toBe(400);
  });

  it('sends the browser back when the vendor refuses or picks a whole agency', async () => {
    const r = setup();
    const me = await r.register();
    r.tokenResponse = { status: 400, body: { error: 'invalid_grant' } };
    expect((await me.connect()).headers.get('location')).toContain('connect=failed');
    r.tokenResponse = {
      status: 200,
      body: { access_token: 'a', refresh_token: 'b', expires_in: 10, userType: 'Company' },
    };
    expect((await me.connect()).headers.get('location')).toContain('connect=subaccount');
    expect(await me.events()).toEqual([]);
  });

  it('rejects unsigned, wrongly signed and stale webhooks', async () => {
    const r = setup();
    const body = JSON.stringify({ type: 'SMS', locationId: 'loc_1' });
    const other = generateKeyPairSync('ed25519').privateKey;
    for (const headers of [
      {},
      { 'x-ghl-signature': 'nope' },
      { 'x-ghl-signature': sign(null, Buffer.from(body), other).toString('base64') },
    ] as Record<string, string>[])
      expect((await r.call('/webhooks/hl', { method: 'POST', body, headers })).status).toBe(401);

    const hs = JSON.stringify({ type: 'OUTGOING_CHANNEL_MESSAGE_CREATED', portalId: '9' });
    const stamp = (ms: number, secret = 'hs-secret') => ({
      'x-hubspot-request-timestamp': String(ms),
      'x-hubspot-signature-v3': createHmac('sha256', secret)
        .update(`POSThttps://relay.test/webhooks/hubspot${hs}${ms}`)
        .digest('base64'),
    });
    const post = (headers: Record<string, string>) =>
      r.call('/webhooks/hubspot', { method: 'POST', body: hs, headers });
    expect((await post(stamp(Date.now()))).status).toBe(200);
    expect((await post(stamp(Date.now() - 6 * 60_000))).status).toBe(401);
    expect((await post(stamp(Date.now(), 'wrong'))).status).toBe(401);
  });

  it('moves an account to the newest Comms and tells the old one', async () => {
    const r = setup();
    const a = await r.register();
    const b = await r.register();
    await a.connect();
    await a.drain();
    await b.connect();
    expect((await a.events()).map((e) => e.type)).toEqual(['account.revoked']);
    // The old instance can no longer refresh or receive for it.
    expect((await a.refresh('loc_1')).status).toBe(400);
    await b.drain();
    await r.ghlWebhook({ type: 'SMS', locationId: 'loc_1', messageId: 'm' });
    expect(await b.events()).toHaveLength(1);
  });

  it('tells apart a dead refresh token and a vendor outage', async () => {
    const r = setup();
    const me = await r.register();
    await me.connect();
    r.tokenResponse = { status: 503, body: {} };
    expect((await me.refresh('loc_1')).status).toBe(502);
    r.tokenResponse = { status: 400, body: {} };
    const dead = await me.refresh('loc_1');
    expect(dead.status).toBe(400);
    expect(((await dead.json()) as { error: { code: string } }).error.code).toBe('invalid_grant');
  });

  it('can require an access code', async () => {
    const r = setup({ accessCodes: ['letmein'] });
    expect((await r.tryRegister()).status).toBe(403);
    expect((await r.tryRegister('wrong')).status).toBe(403);
    expect((await r.tryRegister('letmein')).status).toBe(201);
  });

  it('forwards private hook URLs only to their owner', async () => {
    const r = setup();
    const a = await r.register();
    const b = await r.register();
    const hook = (await (await a.api('POST', '/v1/hooks')).json()) as {
      hookId: string;
      url: string;
    };
    await b.api('DELETE', `/v1/hooks/${hook.hookId}`); // not theirs: no effect
    const res = await r.call(hook.url, {
      method: 'POST',
      body: '{"hi":1}',
      headers: { 'x-api-key': 's3', cookie: 'secret=1' },
    });
    expect(res.status).toBe(200);
    const [e] = await a.events();
    expect(e).toMatchObject({ type: 'hook', hookId: hook.hookId, body: '{"hi":1}' });
    expect((e as { headers: object }).headers).toMatchObject({ 'x-api-key': 's3' });
    expect((e as { headers: object }).headers).not.toHaveProperty('cookie');
    expect(await b.events()).toEqual([]);
  });

  it('wakes a waiting instance as soon as an event lands', async () => {
    const r = setup();
    const me = await r.register();
    await me.connect();
    await me.drain();
    const started = Date.now();
    const waiting = me.events(20);
    setTimeout(() => void r.ghlWebhook({ type: 'SMS', locationId: 'loc_1' }), 50);
    expect(await waiting).toHaveLength(1);
    expect(Date.now() - started).toBeLessThan(2000);
  });
});
