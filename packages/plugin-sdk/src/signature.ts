/**
 * Request signing shared by outbound webhooks and remote plugins.
 *
 * Header format (Stripe-style, so existing tooling and habits carry over):
 *
 *     Comms-Signature: t=1732900000,v1=<hex HMAC-SHA256 of "<t>.<raw body>">
 *
 * Uses Web Crypto only, so verification works unchanged on Node 18+,
 * Cloudflare Workers, Deno, Bun and Vercel Edge.
 */

export const SIGNATURE_HEADER = 'comms-signature';

/** Signatures older than this are rejected, which stops replays of captured requests. */
export const DEFAULT_TOLERANCE_SECONDS = 300;

const encoder = new TextEncoder();

async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(message));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, '0')).join('');
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Build the `Comms-Signature` header value for a raw body. */
export async function signPayload(
  secret: string,
  body: string,
  timestamp: number = Math.floor(Date.now() / 1000),
): Promise<string> {
  return `t=${timestamp},v1=${await hmacHex(secret, `${timestamp}.${body}`)}`;
}

export function parseSignatureHeader(
  header: string | null | undefined,
): { timestamp: number; signatures: string[] } | null {
  if (!header) return null;
  let timestamp = NaN;
  const signatures: string[] = [];
  for (const part of header.split(',')) {
    const [k, v] = part.trim().split('=', 2);
    if (!k || !v) continue;
    if (k === 't') timestamp = Number(v);
    else if (k === 'v1') signatures.push(v);
  }
  if (!Number.isFinite(timestamp) || signatures.length === 0) return null;
  return { timestamp, signatures };
}

/**
 * Check a request came from Comms. Pass the RAW body string (before JSON
 * parsing) and the `Comms-Signature` header.
 *
 *     const ok = await verifySignature(env.COMMS_SECRET, await req.text(), req.headers.get('comms-signature'));
 */
export async function verifySignature(
  secret: string,
  body: string,
  header: string | null | undefined,
  opts: { toleranceSeconds?: number; now?: number } = {},
): Promise<boolean> {
  const parsed = parseSignatureHeader(header);
  if (!parsed) return false;
  const now = opts.now ?? Math.floor(Date.now() / 1000);
  const tolerance = opts.toleranceSeconds ?? DEFAULT_TOLERANCE_SECONDS;
  if (Math.abs(now - parsed.timestamp) > tolerance) return false;
  const expected = await hmacHex(secret, `${parsed.timestamp}.${body}`);
  return parsed.signatures.some((s) => timingSafeEqual(s, expected));
}
