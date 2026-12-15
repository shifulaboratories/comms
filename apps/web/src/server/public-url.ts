import 'server-only';
import { headers } from 'next/headers';
import { loadConfig } from '@comms/core';
import {
  getStoredPublicUrl,
  normalizePublicUrl,
  resolvePublicUrl,
  setStoredPublicUrl,
  shouldRememberDetected,
  type ResolvedPublicUrl,
} from '@comms/db';

function fromHostHeaders(get: (k: string) => string | null): string | null {
  const host = get('x-forwarded-host')?.split(',')[0]?.trim() ?? get('host');
  if (!host) return null;
  const proto =
    get('x-forwarded-proto')?.split(',')[0]?.trim() ??
    (/^(localhost|127\.0\.0\.1|\[::1\])(:|$)/.test(host) ? 'http' : 'https');
  return normalizePublicUrl(`${proto}://${host}`);
}

/**
 * The public base URL people and OAuth clients reach this instance at.
 *
 * APP_URL (or Railway's domain) wins, then the address an admin saved in
 * Settings → Admin → Config. With neither, the host this request arrived on
 * beats the localhost fallback: a Mac mini behind a tunnel or on a LAN is
 * reachable there, not at localhost.
 */
async function resolveWith(get: (k: string) => string | null): Promise<string> {
  const resolved = await resolvePublicUrl(loadConfig());
  // A remembered address is only a stand-in for the worker, which never sees
  // a request; when there is a request, the host it came in on is fresher.
  if (resolved.source === 'environment' || resolved.source === 'admin') return resolved.url;
  return fromHostHeaders(get) ?? resolved.url;
}

export function publicBaseUrlFromRequest(req: Request): Promise<string> {
  return resolveWith((k) => req.headers.get(k));
}

export async function publicBaseUrl(): Promise<string> {
  const h = await headers();
  return resolveWith((k) => h.get(k));
}

/** Where BlueBubbles should send webhooks: WEBHOOK_BASE_URL, else the public URL. */
export async function webhookBaseUrl(): Promise<string> {
  const cfg = loadConfig();
  if (cfg.WEBHOOK_BASE_URL) return cfg.webhookBaseUrl;
  return publicBaseUrl();
}

/** The effective address and where it came from, for the admin panel. */
export async function describePublicUrl(): Promise<
  ResolvedPublicUrl & { detected: string | null }
> {
  const h = await headers();
  const resolved = await resolvePublicUrl(loadConfig());
  return { ...resolved, detected: fromHostHeaders((k) => h.get(k)) };
}

/**
 * Remember the address this request came in on, so the worker (which never
 * sees a request) builds webhook URLs that BlueBubbles can reach. A no-op
 * when the environment names the URL, an admin saved one, or the request is
 * from localhost. Never throws: this rides along on setup and connect.
 */
export async function rememberRequestOrigin(): Promise<void> {
  try {
    const cfg = loadConfig();
    if (cfg.appUrlExplicit) return;
    const h = await headers();
    const detected = fromHostHeaders((k) => h.get(k));
    if (!detected) return;
    const current = await getStoredPublicUrl();
    if (shouldRememberDetected(current, detected)) await setStoredPublicUrl(detected, 'detected');
  } catch {
    /* best effort */
  }
}
