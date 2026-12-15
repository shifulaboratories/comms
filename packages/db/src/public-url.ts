import { eq } from 'drizzle-orm';
import { getDb } from './client.js';
import { appSettings } from './schema/system.js';

/**
 * The address people (and BlueBubbles) reach this instance at, without
 * making anyone set APP_URL.
 *
 * Railway tells us the public domain; everywhere else (a Mac mini behind a
 * tunnel, Docker on a LAN box, Cloudflare) the app used to fall back to
 * http://localhost:3000 until someone set APP_URL by hand and redeployed. Now
 * the web app remembers the address the admin actually opened it on, and an
 * admin can change it from Settings → Admin → Config. Both web and worker read
 * it from the database, so the worker's webhook repairs use the same address.
 *
 * Order, first match wins:
 *   1. APP_URL (or Railway's domain) from the environment — the deployment knows best.
 *   2. The saved address (set by an admin, or remembered at setup).
 *   3. The localhost fallback.
 */

export const PUBLIC_URL_SETTING_KEY = 'public_url';

export interface StoredPublicUrl {
  url: string;
  /** `admin`: typed in Settings. `detected`: remembered from a request. */
  source: 'admin' | 'detected';
  savedAt: string;
}

export type PublicUrlSource = 'environment' | 'admin' | 'detected' | 'default';

export interface ResolvedPublicUrl {
  url: string;
  source: PublicUrlSource;
}

const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)$/i;

/**
 * Turn what someone typed (or a request origin) into a clean base URL:
 * scheme + host + port, no path, no trailing slash. Returns null with no
 * throw for anything that isn't an http(s) address, so callers can show a
 * friendly message instead of a stack trace.
 */
export function normalizePublicUrl(input: string | null | undefined): string | null {
  const raw = input?.trim();
  if (!raw) return null;
  // People paste "inbox.example.com" — assume https, like a browser would.
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (!parsed.hostname || parsed.username || parsed.password) return null;
  return parsed.origin;
}

/** True for localhost-style addresses nothing outside this machine can reach. */
export function isLocalUrl(url: string): boolean {
  try {
    return LOCAL_HOST.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

/** Pure decision, shared by web and worker and tested on its own. */
export function pickPublicUrl(input: {
  /** APP_URL / Railway domain when the environment set one, else null. */
  envUrl: string | null;
  stored: StoredPublicUrl | null | undefined;
  /** The localhost fallback from the environment config. */
  fallback: string;
}): ResolvedPublicUrl {
  if (input.envUrl) return { url: input.envUrl.replace(/\/$/, ''), source: 'environment' };
  const stored = normalizePublicUrl(input.stored?.url);
  if (stored) return { url: stored, source: input.stored?.source ?? 'detected' };
  return { url: input.fallback.replace(/\/$/, ''), source: 'default' };
}

/**
 * Whether a detected origin should replace what is saved. An admin's choice is
 * never overwritten by detection, a public address beats a local one, and a
 * custom domain beats Cloudflare's workers.dev name once both have been seen.
 */
export function shouldRememberDetected(
  current: StoredPublicUrl | null | undefined,
  detected: string,
): boolean {
  if (isLocalUrl(detected)) return false;
  if (!current?.url) return true;
  if (current.source === 'admin') return false;
  if (current.url === detected) return false;
  if (isLocalUrl(current.url)) return true;
  const host = (u: string) => {
    try {
      return new URL(u).hostname;
    } catch {
      return '';
    }
  };
  return host(current.url).endsWith('.workers.dev') && !host(detected).endsWith('.workers.dev');
}

let cache: { value: StoredPublicUrl | null; at: number } | null = null;
const CACHE_MS = 15_000;

export async function getStoredPublicUrl(): Promise<StoredPublicUrl | null> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.value;
  const row = await getDb().query.appSettings.findFirst({
    where: eq(appSettings.key, PUBLIC_URL_SETTING_KEY),
  });
  const value = (row?.value as StoredPublicUrl | undefined) ?? null;
  cache = { value, at: Date.now() };
  return value;
}

/** Save (or with null, forget) the address. Returns what was stored. */
export async function setStoredPublicUrl(
  url: string | null,
  source: StoredPublicUrl['source'],
): Promise<StoredPublicUrl | null> {
  const db = getDb();
  if (url === null) {
    await db.delete(appSettings).where(eq(appSettings.key, PUBLIC_URL_SETTING_KEY));
    cache = { value: null, at: Date.now() };
    return null;
  }
  const value: StoredPublicUrl = { url, source, savedAt: new Date().toISOString() };
  await db
    .insert(appSettings)
    .values({ key: PUBLIC_URL_SETTING_KEY, value })
    .onConflictDoUpdate({ target: appSettings.key, set: { value } });
  cache = { value, at: Date.now() };
  return value;
}

/**
 * The effective public URL and the webhook base for BlueBubbles, given the
 * environment's view. `cfg` is `loadConfig()` from @comms/core (passed in so
 * this package keeps no dependency on core).
 */
export async function resolvePublicUrl(cfg: {
  appUrl: string;
  appUrlExplicit: boolean;
}): Promise<ResolvedPublicUrl> {
  if (cfg.appUrlExplicit)
    return pickPublicUrl({ envUrl: cfg.appUrl, stored: null, fallback: cfg.appUrl });
  const stored = await getStoredPublicUrl().catch(() => null);
  return pickPublicUrl({ envUrl: null, stored, fallback: cfg.appUrl });
}

export async function resolveWebhookBaseUrl(cfg: {
  appUrl: string;
  appUrlExplicit: boolean;
  WEBHOOK_BASE_URL?: string;
}): Promise<string> {
  if (cfg.WEBHOOK_BASE_URL) return cfg.WEBHOOK_BASE_URL.replace(/\/$/, '');
  return (await resolvePublicUrl(cfg)).url;
}

/** Tests only. */
export function _resetPublicUrlCache() {
  cache = null;
}
