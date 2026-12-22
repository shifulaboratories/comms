import { createHash, randomBytes } from 'node:crypto';
import {
  EVENT_TTL_MS,
  isInstancePublicKey,
  isRelayProvider,
  safeEqual,
  seal,
  verifyGoHighLevel,
  verifyHubSpotV3,
  type RelayEventInput,
  type RelayInfo,
  type RelayProvider,
  type TokenSet,
} from '@comms/connect';
import type { RelayConfig, VendorApp } from './config.js';
import { confirmPage, messagePage } from './pages.js';
import type { Instance, Store } from './store.js';

const SESSION_TTL_MS = 15 * 60_000;
const MAX_BODY = 1024 * 1024;
const MAX_QUEUE = 10_000;
const MAX_HOOKS = 50;
const VENDOR_NAME: Record<RelayProvider, string> = {
  gohighlevel: 'GoHighLevel',
  hubspot: 'HubSpot',
};

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const token = (n = 32) => randomBytes(n).toString('base64url');

export interface RelayDeps {
  config: RelayConfig;
  store: Store;
  fetch?: typeof fetch;
  now?: () => number;
  log?: (level: 'info' | 'warn' | 'error', msg: string, data?: Record<string, unknown>) => void;
  /** How often a waiting instance re-reads the queue; other replicas can't wake it. */
  pollMs?: number;
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code = 'error',
  ) {
    super(message);
  }
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
}

function html(body: string, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(body, {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      // The confirm page must not be framed, or its button could be click-jacked.
      'content-security-policy':
        "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
      'x-frame-options': 'DENY',
      'referrer-policy': 'no-referrer',
      ...headers,
    },
  });
}

async function readBody(req: Request): Promise<string> {
  if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY)
    throw new HttpError(413, 'Body too large.');
  const text = await req.text();
  if (Buffer.byteLength(text) > MAX_BODY) throw new HttpError(413, 'Body too large.');
  return text;
}

async function readJson(req: Request): Promise<Record<string, unknown>> {
  try {
    const v = JSON.parse((await readBody(req)) || '{}') as unknown;
    if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>;
  } catch (err) {
    if (err instanceof HttpError) throw err;
  }
  throw new HttpError(400, 'Send a JSON object.');
}

export function createRelay(deps: RelayDeps) {
  const { config, store } = deps;
  const f = deps.fetch ?? fetch;
  const now = deps.now ?? Date.now;
  const log = deps.log ?? (() => {});
  const waiters = new Map<string, Set<() => void>>();

  // ---- Queue ---------------------------------------------------------------

  async function push(instance: Instance, event: RelayEventInput): Promise<void> {
    const id = `rev_${token(18)}`;
    const plain = JSON.stringify({ ...event, id, at: new Date(now()).toISOString() });
    const ok = await store.pushEvent(
      instance.id,
      { id, sealed: seal(instance.publicKey, id, plain) },
      now() + EVENT_TTL_MS,
      MAX_QUEUE,
    );
    if (!ok) {
      log('warn', 'queue full, event refused', { instance: instance.id });
      // A vendor retries on 5xx, by when the instance may have caught up.
      throw new HttpError(503, 'This Comms is not collecting its events.');
    }
    for (const wake of waiters.get(instance.id) ?? []) wake();
  }

  async function waitForEvents(instanceId: string, waitMs: number, signal: AbortSignal) {
    const deadline = Date.now() + waitMs;
    for (;;) {
      // Listen before reading, so an event landing between the two still wakes us.
      let wake = () => {};
      const woken = new Promise<void>((r) => (wake = r));
      const set = waiters.get(instanceId) ?? new Set();
      waiters.set(instanceId, set);
      set.add(wake);
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const events = await store.listEvents(instanceId, 50, now());
        const left = deadline - Date.now();
        if (events.length || left <= 0 || signal.aborted) return events;
        signal.addEventListener('abort', wake, { once: true });
        timer = setTimeout(wake, Math.min(left, deps.pollMs ?? 3000));
        await woken;
      } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', wake);
        set.delete(wake);
        if (!set.size) waiters.delete(instanceId);
      }
    }
  }

  // ---- Vendors -------------------------------------------------------------

  function appFor(provider: unknown): { provider: RelayProvider; app: VendorApp } {
    const app = isRelayProvider(provider) ? config.apps[provider] : undefined;
    if (!isRelayProvider(provider) || !app)
      throw new HttpError(400, 'This relay does not offer that service.', 'provider_unavailable');
    return { provider, app };
  }

  async function requestTokens(
    provider: RelayProvider,
    app: VendorApp,
    grant: Record<string, string>,
  ): Promise<{ tokens: TokenSet; accountId: string | null }> {
    let res: Response;
    try {
      res = await f(app.tokenUrl, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          accept: 'application/json',
          ...(provider === 'gohighlevel' ? { version: 'v3' } : {}),
        },
        body: new URLSearchParams({
          client_id: app.clientId,
          client_secret: app.clientSecret,
          ...(provider === 'gohighlevel' ? { user_type: 'Location' } : {}),
          ...grant,
        }),
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new HttpError(502, `${VENDOR_NAME[provider]} did not answer.`, 'vendor_unreachable');
    }
    const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!res.ok) {
      log('warn', 'token request refused', { provider, status: res.status });
      // 4xx is about this grant and won't get better; 429 and 5xx might.
      // Nor is a wrong app secret the account's fault: nobody should be disconnected for it.
      const final =
        res.status >= 400 &&
        res.status < 500 &&
        res.status !== 429 &&
        body?.error !== 'invalid_client';
      throw final
        ? new HttpError(400, `${VENDOR_NAME[provider]} refused the sign-in.`, 'invalid_grant')
        : new HttpError(502, `${VENDOR_NAME[provider]} had a problem.`, 'vendor_unreachable');
    }
    const accessToken = body?.access_token;
    const refreshToken = body?.refresh_token ?? grant.refresh_token;
    if (typeof accessToken !== 'string' || typeof refreshToken !== 'string')
      throw new HttpError(502, `${VENDOR_NAME[provider]} sent no token.`, 'vendor_unreachable');
    const account = provider === 'gohighlevel' ? body?.locationId : body?.hub_id;
    return {
      tokens: {
        accessToken,
        refreshToken,
        expiresIn: Number(body?.expires_in) || 1800,
        scope: typeof body?.scope === 'string' ? body.scope : undefined,
      },
      accountId: account ? String(account) : null,
    };
  }

  // ---- Instance API (/v1) --------------------------------------------------

  async function authenticate(req: Request): Promise<Instance> {
    const [, id, secret] =
      /^Bearer (ins_[\w-]+)\.([\w-]+)$/.exec(req.headers.get('authorization') ?? '') ?? [];
    const instance = id ? await store.getInstance(id) : null;
    if (!instance || !secret || !safeEqual(instance.tokenHash, sha(secret)))
      throw new HttpError(401, 'Unknown instance.', 'unauthorized');
    return instance;
  }

  const hits = new Map<string, { n: number; until: number }>();
  function limit(key: string, max: number, windowMs: number) {
    const t = now();
    if (hits.size > 10_000) for (const [k, h] of hits) if (h.until <= t) hits.delete(k);
    const h = hits.get(key);
    if (!h || h.until <= t) return void hits.set(key, { n: 1, until: t + windowMs });
    if (++h.n > max)
      throw new HttpError(429, 'Too many requests. Try again later.', 'rate_limited');
  }

  async function api(req: Request, url: URL, ip: string): Promise<Response> {
    const route = `${req.method} ${url.pathname}`;

    if (route === 'POST /v1/instances') {
      limit(`register:${ip}`, 20, 60 * 60_000);
      const body = await readJson(req);
      if (config.accessCodes.length) {
        const code = typeof body.accessCode === 'string' ? body.accessCode : '';
        if (!config.accessCodes.some((c) => safeEqual(sha(c), sha(code))))
          throw new HttpError(403, 'This relay needs an access code.', 'access_code');
      }
      if (!isInstancePublicKey(body.publicKey)) throw new HttpError(400, 'publicKey is required.');
      const id = `ins_${token(12)}`;
      const secret = token();
      await store.createInstance({ id, tokenHash: sha(secret), publicKey: body.publicKey });
      log('info', 'instance registered', { instance: id });
      return json({ instanceId: id, token: `${id}.${secret}` }, 201);
    }

    const me = await authenticate(req);

    if (route === 'GET /v1/me') {
      const info: RelayInfo = {
        instanceId: me.id,
        providers: (Object.keys(config.apps) as RelayProvider[]).map((id) => ({
          id,
          ...(id === 'hubspot' && config.hubspotChannelId
            ? { channelId: config.hubspotChannelId }
            : {}),
        })),
      };
      return json(info);
    }
    if (route === 'DELETE /v1/me') {
      await store.deleteInstance(me.id);
      return json({ ok: true });
    }

    if (route === 'POST /v1/oauth/start') {
      const body = await readJson(req);
      const { provider } = appFor(body.provider);
      let returnUrl: URL;
      try {
        returnUrl = new URL(String(body.returnUrl));
      } catch {
        throw new HttpError(400, 'returnUrl must be a full URL.');
      }
      if (!['http:', 'https:'].includes(returnUrl.protocol))
        throw new HttpError(400, 'returnUrl must be http or https.');
      const id = `ses_${token(24)}`;
      await store.putSession({
        id,
        instanceId: me.id,
        provider,
        returnUrl: returnUrl.href,
        browserHash: null,
        expiresAt: now() + SESSION_TTL_MS,
      });
      return json({ sessionId: id, url: `${config.publicUrl}/connect/${id}` });
    }

    if (route === 'POST /v1/oauth/refresh') {
      const body = await readJson(req);
      const { provider, app } = appFor(body.provider);
      if (typeof body.refreshToken !== 'string' || typeof body.accountId !== 'string')
        throw new HttpError(400, 'accountId and refreshToken are required.');
      if ((await store.getAccount(provider, body.accountId)) !== me.id)
        throw new HttpError(400, 'That account is not connected here.', 'invalid_grant');
      const { tokens } = await requestTokens(provider, app, {
        grant_type: 'refresh_token',
        refresh_token: body.refreshToken,
      });
      return json(tokens);
    }

    const account = /^\/v1\/accounts\/([a-z]+)\/([^/]+)$/.exec(url.pathname);
    if (account && req.method === 'DELETE') {
      if (!isRelayProvider(account[1])) throw new HttpError(404, 'Not found.');
      await store.deleteAccount(account[1], decodeURIComponent(account[2]!), me.id);
      return json({ ok: true });
    }

    if (route === 'POST /v1/hooks') {
      if ((await store.countHooks(me.id)) >= MAX_HOOKS)
        throw new HttpError(429, 'Too many hook URLs. Remove one first.', 'rate_limited');
      const id = `hk_${token(24)}`;
      await store.putHook(id, me.id);
      return json({ hookId: id, url: `${config.publicUrl}/in/${id}` }, 201);
    }
    const hook = /^\/v1\/hooks\/(hk_[\w-]+)$/.exec(url.pathname);
    if (hook && req.method === 'DELETE') {
      await store.deleteHook(hook[1]!, me.id);
      return json({ ok: true });
    }

    if (route === 'GET /v1/events') {
      const wait = Math.min(Math.max(Number(url.searchParams.get('wait')) || 0, 0), 25);
      return json({ events: await waitForEvents(me.id, wait * 1000, req.signal) });
    }
    if (route === 'POST /v1/events/ack') {
      const { ids } = await readJson(req);
      if (!Array.isArray(ids)) throw new HttpError(400, 'ids must be an array.');
      await store.ackEvents(
        me.id,
        ids.filter((i): i is string => typeof i === 'string').slice(0, 200),
      );
      return json({ ok: true });
    }
    throw new HttpError(404, 'Not found.');
  }

  // ---- OAuth in the browser ------------------------------------------------

  /**
   * Everyone shares one vendor app, so a link alone must never be enough: a
   * stranger could start a session on their own Comms and send you the link.
   * The confirm page names the Comms that will get access, and only the browser
   * that pressed Continue there can finish.
   */
  const COOKIE = 'comms_connect';
  const secure = config.publicUrl.startsWith('https:') ? '; Secure' : '';

  async function connect(req: Request, id: string): Promise<Response> {
    const s = await store.getSession(id);
    const app = s ? config.apps[s.provider] : undefined;
    if (!s || !app || s.expiresAt <= now())
      return html(messagePage('This link has expired', 'Start again from Comms.'), 410);
    if (req.method === 'GET')
      return html(confirmPage(VENDOR_NAME[s.provider], new URL(s.returnUrl).host));
    if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed.');
    const origin = req.headers.get('origin');
    // Referrer-Policy: no-referrer makes browsers send "null" for the form post.
    if (origin && origin !== 'null' && origin !== new URL(config.publicUrl).origin)
      throw new HttpError(403, 'Open the link from Comms again.');
    if (req.headers.get('sec-fetch-site') === 'cross-site')
      throw new HttpError(403, 'Open the link from Comms again.');

    const browser = token();
    await store.putSession({ ...s, browserHash: sha(browser) });
    const to = new URL(app.authorizeUrl);
    to.searchParams.set('response_type', 'code');
    to.searchParams.set('client_id', app.clientId);
    to.searchParams.set('redirect_uri', `${config.publicUrl}/oauth/callback`);
    to.searchParams.set('scope', app.scopes.join(' '));
    if (app.optionalScopes.length)
      to.searchParams.set('optional_scope', app.optionalScopes.join(' '));
    to.searchParams.set('state', s.id);
    return new Response(null, {
      status: 303,
      headers: {
        location: to.href,
        'cache-control': 'no-store',
        'set-cookie': `${COOKIE}=${browser}; Path=/oauth; HttpOnly; SameSite=Lax; Max-Age=900${secure}`,
      },
    });
  }

  async function callback(req: Request, url: URL): Promise<Response> {
    const state = url.searchParams.get('state');
    const cookie = new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w-]+)`).exec(
      req.headers.get('cookie') ?? '',
    )?.[1];
    const pending = state ? await store.getSession(state) : null;
    if (
      !state ||
      !pending?.browserHash ||
      pending.expiresAt <= now() ||
      !cookie ||
      !safeEqual(pending.browserHash, sha(cookie))
    )
      return html(
        messagePage(
          'Start from Comms',
          'Open Settings, Admin, Apps in your Comms and press Connect there. This page only finishes a connection that was started there.',
        ),
        400,
      );
    const s = await store.takeSession(state);
    if (!s) return html(messagePage('This link has expired', 'Start again from Comms.'), 410);

    const back = (result: 'ok' | 'cancelled' | 'failed' | 'subaccount') => {
      const to = new URL(s.returnUrl);
      to.searchParams.set('connect', result);
      to.searchParams.set('provider', s.provider);
      return new Response(null, {
        status: 303,
        headers: {
          location: to.href,
          'cache-control': 'no-store',
          'set-cookie': `${COOKIE}=; Path=/oauth; HttpOnly; SameSite=Lax; Max-Age=0${secure}`,
        },
      });
    };

    const code = url.searchParams.get('code');
    if (!code) return back('cancelled');
    try {
      const { app } = appFor(s.provider);
      const { tokens, accountId } = await requestTokens(s.provider, app, {
        grant_type: 'authorization_code',
        code,
        redirect_uri: `${config.publicUrl}/oauth/callback`,
      });
      // An agency-wide GoHighLevel install has no sub-account to message from.
      if (!accountId) return back('subaccount');
      const instance = await store.getInstance(s.instanceId);
      if (!instance) return back('failed');
      const previous = await store.putAccount(s.provider, accountId, s.instanceId);
      if (previous && previous !== s.instanceId) {
        const old = await store.getInstance(previous);
        if (old)
          await push(old, {
            type: 'account.revoked',
            provider: s.provider,
            accountId,
            reason: 'replaced',
          }).catch(() => {});
      }
      await push(instance, {
        type: 'oauth.connected',
        sessionId: s.id,
        provider: s.provider,
        accountId,
        tokens,
      });
      log('info', 'account connected', { provider: s.provider, instance: instance.id });
      return back('ok');
    } catch (err) {
      log('warn', 'oauth callback failed', { err: (err as Error).message });
      return back('failed');
    }
  }

  // ---- Vendor webhooks -----------------------------------------------------

  async function route(provider: RelayProvider, accountId: unknown, body: unknown) {
    if (typeof accountId !== 'string' && typeof accountId !== 'number') return false;
    const id = String(accountId);
    const instanceId = await store.getAccount(provider, id);
    const instance = instanceId ? await store.getInstance(instanceId) : null;
    if (!instance) return false;
    if (provider === 'gohighlevel' && (body as { type?: unknown }).type === 'UNINSTALL') {
      await push(instance, {
        type: 'account.revoked',
        provider,
        accountId: id,
        reason: 'uninstalled',
      });
      await store.deleteAccount(provider, id, instance.id);
    } else await push(instance, { type: 'webhook', provider, accountId: id, body });
    return true;
  }

  function parse(raw: string): Record<string, unknown> | null {
    try {
      const v = JSON.parse(raw) as unknown;
      return v && typeof v === 'object' && !Array.isArray(v)
        ? (v as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  }

  async function webhooks(req: Request, url: URL): Promise<Response> {
    const raw = await readBody(req);
    // Named "hl": HighLevel's marketplace rejects URLs that carry its brand names.
    if (url.pathname === '/webhooks/hl') {
      if (!verifyGoHighLevel(raw, req.headers.get('x-ghl-signature'), config.goHighLevelKeys))
        throw new HttpError(401, 'Bad signature.');
      const body = parse(raw);
      return json({
        ok: true,
        routed: body ? await route('gohighlevel', body.locationId, body) : false,
      });
    }
    if (url.pathname === '/webhooks/hubspot') {
      const app = config.apps.hubspot;
      if (
        !app ||
        !verifyHubSpotV3({
          clientSecret: app.clientSecret,
          method: req.method,
          uri: `${config.publicUrl}${url.pathname}${url.search}`,
          rawBody: raw,
          signature: req.headers.get('x-hubspot-signature-v3'),
          timestamp: req.headers.get('x-hubspot-request-timestamp'),
          now: now(),
        })
      )
        throw new HttpError(401, 'Bad signature.');
      const body = parse(raw);
      return json({ ok: true, routed: body ? await route('hubspot', body.portalId, body) : false });
    }
    throw new HttpError(404, 'Not found.');
  }

  /** A private URL that forwards to one instance, for a Comms with no public address. */
  async function hookIn(req: Request, id: string): Promise<Response> {
    const instanceId = await store.getHook(id);
    const instance = instanceId ? await store.getInstance(instanceId) : null;
    if (!instance) throw new HttpError(404, 'Not found.');
    limit(`hook:${id}`, 1200, 60_000);
    const body = await readBody(req);
    const headers: Record<string, string> = {};
    for (const [k, v] of req.headers)
      if (k === 'content-type' || k.startsWith('x-')) headers[k] = v.slice(0, 2000);
    await push(instance, { type: 'hook', hookId: id, headers, body });
    return json({ ok: true });
  }

  // ---- Entry ---------------------------------------------------------------

  return {
    async handle(req: Request, ip = 'unknown'): Promise<Response> {
      const url = new URL(req.url);
      const p = url.pathname;
      try {
        if (p === '/health') return json({ ok: true });
        if (p === '/')
          return html(
            messagePage(
              'Comms Connect',
              'The relay that connects self-hosted Comms to services that need one shared address. Set it up from Settings, Admin, Apps in your Comms.',
            ),
          );
        if (p.startsWith('/v1/')) return await api(req, url, ip);
        const session = /^\/connect\/(ses_[\w-]+)$/.exec(p);
        if (session) return await connect(req, session[1]!);
        if (p === '/oauth/callback' && req.method === 'GET') return await callback(req, url);
        // HubSpot opens this from its own "connect a channel" screen.
        if (p === '/channel/hubspot')
          return html(
            messagePage(
              'Finish in Comms',
              'In your Comms, open Settings, Admin, Apps, choose your HubSpot connection and turn on the inbox channel.',
            ),
          );
        const hook = /^\/in\/(hk_[\w-]+)$/.exec(p);
        if (hook && req.method === 'HEAD') return new Response(null, { status: 200 });
        if (hook && req.method === 'POST') return await hookIn(req, hook[1]!);
        if (p.startsWith('/webhooks/') && req.method === 'POST') return await webhooks(req, url);
        throw new HttpError(404, 'Not found.');
      } catch (err) {
        if (err instanceof HttpError)
          return json({ error: { code: err.code, message: err.message } }, err.status);
        log('error', 'request failed', { path: p.split('/')[1], err: (err as Error).message });
        return json({ error: { code: 'internal', message: 'Something went wrong.' } }, 500);
      }
    },
    prune: () => store.prune(now()),
  };
}

export type Relay = ReturnType<typeof createRelay>;
