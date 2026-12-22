import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { SCOPE_FOR_ACCESS, type Access } from './access';

/**
 * Pure OAuth 2.1 helpers (no database), shared by the authorization server
 * routes and unit-tested on their own.
 */

export const ACCESS_PREFIX = 'comms_oat_';
export const REFRESH_PREFIX = 'comms_ort_';
export const ACCESS_TTL_S = 60 * 60; // 1 hour
export const REFRESH_TTL_S = 90 * 24 * 60 * 60; // 90 days
export const CODE_TTL_S = 5 * 60;

/**
 * `comms` is full access; `comms:drafts` and `comms:read` narrow it (see
 * lib/access.ts). offline_access makes Claude ask for refresh tokens.
 */
export const SCOPE = 'comms';
export const SCOPES_SUPPORTED = [SCOPE, 'comms:drafts', 'comms:read', 'offline_access'];

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

export function newSecret(prefix = ''): string {
  return prefix + randomBytes(32).toString('base64url');
}

/** RFC 7636 S256: BASE64URL(SHA256(verifier)) === challenge, in constant time. */
export function verifyPkce(verifier: string, challenge: string): boolean {
  if (!/^[A-Za-z0-9\-._~]{43,128}$/.test(verifier)) return false;
  const computed = createHash('sha256').update(verifier, 'ascii').digest('base64url');
  const a = Buffer.from(computed);
  const b = Buffer.from(challenge);
  return a.length === b.length && timingSafeEqual(a, b);
}

function isLoopback(u: URL): boolean {
  return (
    u.protocol === 'http:' &&
    (u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]')
  );
}

/**
 * Exact-match a redirect URI against the registered list — except that for
 * loopback redirects (Claude Code, Cursor, local tools) the port is ignored,
 * as RFC 8252 §7.3 requires: native apps pick a free port at run time.
 */
export function redirectUriAllowed(registered: readonly string[], candidate: string): boolean {
  if (registered.includes(candidate)) return true;
  let c: URL;
  try {
    c = new URL(candidate);
  } catch {
    return false;
  }
  if (!isLoopback(c)) return false;
  return registered.some((r) => {
    try {
      const u = new URL(r);
      return (
        isLoopback(u) &&
        u.hostname === c.hostname &&
        u.pathname === c.pathname &&
        u.search === c.search
      );
    } catch {
      return false;
    }
  });
}

/** Redirect URIs a client may register: https anywhere, http only for loopback, or a custom app scheme. */
export function redirectUriAcceptable(uri: string): boolean {
  let u: URL;
  try {
    u = new URL(uri);
  } catch {
    return false;
  }
  if (u.hash) return false;
  if (u.protocol === 'https:') return true;
  if (u.protocol === 'http:') return isLoopback(u);
  // Private-use schemes (cursor://, vscode://) for native apps; never javascript:/data:.
  return (
    /^[a-z][a-z0-9+.-]*:$/.test(u.protocol) &&
    !['javascript:', 'data:', 'file:', 'vbscript:'].includes(u.protocol)
  );
}

/** A Client ID Metadata Document client id: an https URL with a path. */
export function isCimdClientId(clientId: string): boolean {
  try {
    const u = new URL(clientId);
    return u.protocol === 'https:' && u.pathname.length > 1 && !u.hash;
  } catch {
    return false;
  }
}

/** Parse `Authorization: Basic base64(id:secret)` (RFC 6749 §2.3.1, form-encoded parts). */
export function parseBasicAuth(header: string | null): { id: string; secret: string } | null {
  if (!header) return null;
  const m = /^Basic\s+(.+)$/i.exec(header.trim());
  if (!m) return null;
  const decoded = Buffer.from(m[1]!, 'base64').toString('utf8');
  const i = decoded.indexOf(':');
  if (i < 0) return null;
  const dec = (s: string) => decodeURIComponent(s.replace(/\+/g, ' '));
  try {
    return { id: dec(decoded.slice(0, i)), secret: dec(decoded.slice(i + 1)) };
  } catch {
    return null; // malformed percent-encoding: treat as no credentials, not a 500
  }
}

/** Normalise a requested scope string to what we grant. Unknown scopes are dropped, not fatal. */
export function grantedScope(
  requested: string | null | undefined,
  access: Access = 'full',
): string {
  const asked = new Set((requested ?? '').split(/\s+/).filter(Boolean));
  const out = [SCOPE_FOR_ACCESS[access]];
  if (asked.has('offline_access')) out.push('offline_access');
  return out.join(' ');
}

/** Does a requested RFC 8707 `resource` point at this server's MCP endpoint? */
export function resourceMatches(resource: string | null | undefined, baseUrl: string): boolean {
  if (!resource) return true;
  const norm = (s: string) => s.replace(/\/+$/, '');
  const r = norm(resource);
  return r === norm(baseUrl) || r === norm(baseUrl) + '/api/mcp';
}

/** Build a redirect back to the client with params (and the RFC 9207 `iss`). */
export function clientRedirect(
  redirectUri: string,
  params: Record<string, string | undefined>,
): string {
  const u = new URL(redirectUri);
  for (const [k, v] of Object.entries(params)) if (v !== undefined) u.searchParams.set(k, v);
  return u.toString();
}
