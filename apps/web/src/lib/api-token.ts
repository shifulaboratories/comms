import { createHash, randomBytes } from 'node:crypto';

/**
 * Personal API tokens: `comms_pat_<43 url-safe chars>` (32 random bytes).
 *
 * The recognisable prefix lets secret scanners (GitHub, GitGuardian) flag a
 * leaked token, and lets us reject obvious garbage before touching the
 * database. Only the SHA-256 is stored — a fast hash is correct here because
 * the input is 256 bits of randomness, not a guessable password.
 */
export const TOKEN_PREFIX = 'comms_pat_';
const BODY_LEN = 43; // base64url of 32 bytes, no padding

export function generateApiToken(): { token: string; hash: string; prefix: string } {
  const token = TOKEN_PREFIX + randomBytes(32).toString('base64url');
  return { token, hash: hashApiToken(token), prefix: displayPrefix(token) };
}

export function hashApiToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/** What the token list shows: enough to tell two apart, useless to an attacker. */
export function displayPrefix(token: string): string {
  return token.slice(0, TOKEN_PREFIX.length + 6);
}

export function looksLikeApiToken(value: string): boolean {
  return (
    value.startsWith(TOKEN_PREFIX) &&
    value.length === TOKEN_PREFIX.length + BODY_LEN &&
    /^[A-Za-z0-9_-]+$/.test(value.slice(TOKEN_PREFIX.length))
  );
}

/**
 * Pull a token out of a request's headers. `Authorization: Bearer <token>` is
 * the standard; `X-Api-Key` is accepted because some MCP clients only let you
 * set arbitrary headers, not an auth scheme.
 */
export function extractApiToken(headers: Headers): string | null {
  const auth = headers.get('authorization');
  if (auth) {
    const m = /^Bearer\s+(.+)$/i.exec(auth.trim());
    if (m) return m[1]!.trim();
  }
  const key = headers.get('x-api-key');
  return key ? key.trim() : null;
}
