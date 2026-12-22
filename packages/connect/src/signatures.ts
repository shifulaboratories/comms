import { createHmac, createPublicKey, timingSafeEqual, verify } from 'node:crypto';

/**
 * HighLevel's webhook signing key (Ed25519, in force since 2026-12-21 07:30
 * UTC). Published at marketplace.gohighlevel.com/docs/webhook/WebhookIntegrationGuide.
 * The relay can override it, since they rotate it.
 */
export const GOHIGHLEVEL_WEBHOOK_KEYS = [
  'MCowBQYDK2VwAyEAzhX2Zu2n99HuGVhwjXS13e9gkypdaI/p6YN8XLpFLOY=',
];

/** `X-GHL-Signature`: base64 Ed25519 over the raw body. */
export function verifyGoHighLevel(
  rawBody: string,
  signature: string | null | undefined,
  keys: readonly string[] = GOHIGHLEVEL_WEBHOOK_KEYS,
): boolean {
  if (!signature) return false;
  const sig = Buffer.from(signature, 'base64');
  if (sig.length !== 64) return false;
  return keys.some((k) => {
    try {
      const key = createPublicKey({ key: Buffer.from(k, 'base64'), format: 'der', type: 'spki' });
      return verify(null, Buffer.from(rawBody), key, sig);
    } catch {
      return false;
    }
  });
}

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

const HUBSPOT_DECODE: Record<string, string> = {
  '%3A': ':',
  '%2F': '/',
  '%3F': '?',
  '%40': '@',
  '%21': '!',
  '%24': '$',
  '%27': "'",
  '%28': '(',
  '%29': ')',
  '%2A': '*',
  '%2C': ',',
  '%3B': ';',
};

/** `X-HubSpot-Signature-v3`: HMAC-SHA256 of method + URI + body + timestamp, at most 5 minutes old. */
export function verifyHubSpotV3(input: {
  clientSecret: string;
  method: string;
  /** The full URL HubSpot called, as registered (not as a proxy rewrote it). */
  uri: string;
  rawBody: string;
  signature: string | null | undefined;
  timestamp: string | null | undefined;
  now?: number;
}): boolean {
  const { signature, timestamp } = input;
  if (!signature || !timestamp) return false;
  const age = (input.now ?? Date.now()) - Number(timestamp);
  if (!Number.isFinite(age) || Math.abs(age) > 5 * 60_000) return false;
  const uri = input.uri.replace(/%[0-9a-f]{2}/gi, (m) => HUBSPOT_DECODE[m.toUpperCase()] ?? m);
  const expected = createHmac('sha256', input.clientSecret)
    .update(`${input.method}${uri}${input.rawBody}${timestamp}`, 'utf8')
    .digest('base64');
  return safeEqual(expected, signature);
}
