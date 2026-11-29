import 'server-only';
import { headers } from 'next/headers';
import { loadConfig } from '@comms/core';

const LOCAL = /\/\/(localhost|127\.0\.0\.1)(:|\/|$)/;

function fromHostHeaders(get: (k: string) => string | null, fallback: string): string {
  const host = get('x-forwarded-host') ?? get('host');
  if (!host) return fallback;
  const proto =
    get('x-forwarded-proto')?.split(',')[0]?.trim() ??
    (/^(localhost|127\.0\.0\.1)(:|$)/.test(host) ? 'http' : 'https');
  return `${proto}://${host}`;
}

/**
 * The public base URL people and OAuth clients reach this instance at.
 *
 * The configured URL wins. When it is only the localhost fallback (nothing
 * set, not on Railway), the host the request actually arrived on is the
 * better answer: a Mac Mini behind a tunnel or on a LAN is reachable there,
 * not at localhost.
 */
export function publicBaseUrlFromRequest(req: Request): string {
  const configured = loadConfig().appUrl;
  if (!LOCAL.test(configured)) return configured;
  return fromHostHeaders((k) => req.headers.get(k), configured);
}

export async function publicBaseUrl(): Promise<string> {
  const configured = loadConfig().appUrl;
  if (!LOCAL.test(configured)) return configured;
  const h = await headers();
  return fromHostHeaders((k) => h.get(k), configured);
}
