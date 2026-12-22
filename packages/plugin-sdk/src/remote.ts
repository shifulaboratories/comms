import { SIGNATURE_HEADER, verifySignature } from './signature.js';
import type {
  CommsPlugin,
  PluginContext,
  PluginStorage,
  RemoteRequest,
  SettingsValues,
} from './types.js';

export interface RemoteHandlerOptions {
  /** The secret Comms showed when the plugin was installed. */
  secret: string;
  /** Optional persistent storage; defaults to an in-memory map (fine for most lookups). */
  storage?: PluginStorage;
  /** Timeout applied to `ctx.fetch`, in ms. Default 8000. */
  fetchTimeoutMs?: number;
}

/** In-memory storage with TTLs — the default for remote handlers. */
export function memoryStorage(): PluginStorage {
  const map = new Map<string, { value: unknown; expires: number | null }>();
  return {
    async get<T>(key: string) {
      const hit = map.get(key);
      if (!hit) return undefined;
      if (hit.expires !== null && hit.expires < Date.now()) {
        map.delete(key);
        return undefined;
      }
      return hit.value as T;
    },
    async set(key, value, ttlSeconds) {
      map.set(key, { value, expires: ttlSeconds ? Date.now() + ttlSeconds * 1000 : null });
    },
    async delete(key) {
      map.delete(key);
    },
  };
}

/** `fetch` that aborts after `ms`. */
export function fetchWithTimeout(ms: number, base: typeof fetch = fetch): typeof fetch {
  return (input, init) => {
    const signal = AbortSignal.timeout(ms);
    const merged = init?.signal ? AbortSignal.any([init.signal, signal]) : signal;
    return base(input, { ...init, signal: merged });
  };
}

const consoleLogger = {
  info: (msg: string, data?: Record<string, unknown>) => console.log(msg, data ?? ''),
  warn: (msg: string, data?: Record<string, unknown>) => console.warn(msg, data ?? ''),
  error: (msg: string, data?: Record<string, unknown>) => console.error(msg, data ?? ''),
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/**
 * Serve a plugin over HTTPS so any Comms instance can install it by URL.
 *
 *     // Cloudflare Worker
 *     import plugin from './plugin';
 *     export default {
 *       fetch: (req, env) =>
 *         req.method === 'GET'
 *           ? Response.json(plugin.manifest)          // the manifest URL
 *           : createRemoteHandler(plugin, { secret: env.COMMS_SECRET })(req),
 *     };
 *
 * The handler verifies the `Comms-Signature` header, dispatches to the right
 * hook and returns JSON. A GET returns the manifest, so the same URL works as
 * both the manifest URL and the endpoint.
 */
export function createRemoteHandler<S extends SettingsValues>(
  plugin: CommsPlugin<S>,
  opts: RemoteHandlerOptions,
): (req: Request) => Promise<Response> {
  const storage = opts.storage ?? memoryStorage();
  const timedFetch = fetchWithTimeout(opts.fetchTimeoutMs ?? 8000);

  return async (req) => {
    if (req.method === 'GET') return json(plugin.manifest);
    if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

    const raw = await req.text();
    const ok = await verifySignature(opts.secret, raw, req.headers.get(SIGNATURE_HEADER));
    if (!ok) return json({ error: 'Invalid signature' }, 401);

    let body: RemoteRequest;
    try {
      body = JSON.parse(raw) as RemoteRequest;
    } catch {
      return json({ error: 'Body must be JSON' }, 400);
    }

    const ctx: PluginContext<S> = {
      settings: (body.settings ?? {}) as S,
      fetch: timedFetch,
      storage,
      log: consoleLogger,
      appUrl: req.headers.get('comms-app-url'),
    };

    try {
      switch (body.type) {
        case 'test':
          return json(plugin.test ? await plugin.test(ctx) : { ok: true });
        case 'lookup':
          if (!plugin.lookup) return json({ error: 'lookup not supported' }, 404);
          return json(await plugin.lookup(ctx, body.subject));
        case 'event':
          if (!plugin.onEvent) return json({ error: 'events not supported' }, 404);
          await plugin.onEvent(ctx, body.event);
          return json({ ok: true });
        case 'crm.upsertContact':
          if (!plugin.crm) return json({ error: 'crm not supported' }, 404);
          return json(await plugin.crm.upsertContact(ctx, body.subject));
        case 'crm.logConversation':
          if (!plugin.crm?.logConversation) return json({ error: 'not supported' }, 404);
          await plugin.crm.logConversation(ctx, body.externalId, body.log);
          return json({ ok: true });
        case 'crm.pullContacts':
          if (!plugin.crm?.pullContacts) return json({ error: 'not supported' }, 404);
          return json(await plugin.crm.pullContacts(ctx, body.cursor));
        case 'action':
          if (!plugin.runAction) return json({ error: 'actions not supported' }, 404);
          return json(await plugin.runAction(ctx, body.request));
        default:
          return json({ error: 'Unknown request type' }, 400);
      }
    } catch (err) {
      return json({ error: err instanceof Error ? err.message : String(err) }, 500);
    }
  };
}
