import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import {
  clientRedirect,
  grantedScope,
  isCimdClientId,
  newSecret,
  parseBasicAuth,
  redirectUriAcceptable,
  redirectUriAllowed,
  resourceMatches,
  verifyPkce,
} from '../src/lib/oauth';

const challengeOf = (v: string) => createHash('sha256').update(v).digest('base64url');

describe('verifyPkce', () => {
  const verifier = 'a'.repeat(43);
  it('accepts the matching S256 challenge', () => {
    expect(verifyPkce(verifier, challengeOf(verifier))).toBe(true);
  });
  it('rejects a wrong verifier', () => {
    expect(verifyPkce('b'.repeat(43), challengeOf(verifier))).toBe(false);
  });
  it('rejects verifiers outside RFC 7636 length and charset', () => {
    expect(verifyPkce('short', challengeOf('short'))).toBe(false);
    const bad = 'a'.repeat(42) + '!';
    expect(verifyPkce(bad, challengeOf(bad))).toBe(false);
  });
});

describe('redirectUriAllowed', () => {
  it('matches registered URIs exactly', () => {
    expect(
      redirectUriAllowed(
        ['https://claude.ai/api/mcp/auth_callback'],
        'https://claude.ai/api/mcp/auth_callback',
      ),
    ).toBe(true);
    expect(
      redirectUriAllowed(
        ['https://claude.ai/api/mcp/auth_callback'],
        'https://claude.ai/api/mcp/auth_callback/x',
      ),
    ).toBe(false);
    expect(redirectUriAllowed(['https://claude.ai/cb'], 'https://evil.example/cb')).toBe(false);
  });
  it('ignores the port for loopback redirects only', () => {
    expect(
      redirectUriAllowed(['http://localhost:3000/callback'], 'http://localhost:54123/callback'),
    ).toBe(true);
    expect(
      redirectUriAllowed(['http://127.0.0.1/callback'], 'http://127.0.0.1:8080/callback'),
    ).toBe(true);
    expect(
      redirectUriAllowed(['http://localhost:3000/callback'], 'http://localhost:3000/other'),
    ).toBe(false);
    expect(redirectUriAllowed(['https://app.example:443/cb'], 'https://app.example:8443/cb')).toBe(
      false,
    );
  });
});

describe('redirectUriAcceptable', () => {
  it('allows https, loopback http and app schemes', () => {
    expect(redirectUriAcceptable('https://chatgpt.com/connector_platform_oauth_redirect')).toBe(
      true,
    );
    expect(redirectUriAcceptable('http://localhost:33418/callback')).toBe(true);
    expect(redirectUriAcceptable('cursor://anysphere.cursor-retrieval/oauth/callback')).toBe(true);
  });
  it('refuses plain http, fragments and script schemes', () => {
    expect(redirectUriAcceptable('http://example.com/cb')).toBe(false);
    expect(redirectUriAcceptable('https://example.com/cb#x')).toBe(false);
    expect(redirectUriAcceptable('javascript:alert(1)')).toBe(false);
    expect(redirectUriAcceptable('not a url')).toBe(false);
  });
});

describe('isCimdClientId', () => {
  it('needs an https URL with a path', () => {
    expect(isCimdClientId('https://claude.ai/oauth/mcp-oauth-client-metadata')).toBe(true);
    expect(isCimdClientId('https://claude.ai/')).toBe(false);
    expect(isCimdClientId('http://claude.ai/meta')).toBe(false);
    expect(isCimdClientId('cli_abc')).toBe(false);
  });
});

describe('parseBasicAuth', () => {
  it('decodes id and secret', () => {
    const h = 'Basic ' + Buffer.from('cli_1:s%3Acret').toString('base64');
    expect(parseBasicAuth(h)).toEqual({ id: 'cli_1', secret: 's:cret' });
  });
  it('returns null for other schemes or malformed values', () => {
    expect(parseBasicAuth(null)).toBeNull();
    expect(parseBasicAuth('Bearer x')).toBeNull();
    expect(parseBasicAuth('Basic ' + Buffer.from('nocolon').toString('base64'))).toBeNull();
  });
});

describe('grantedScope', () => {
  it('always grants comms and keeps offline_access, dropping unknowns', () => {
    expect(grantedScope(undefined)).toBe('comms');
    expect(grantedScope('comms offline_access admin')).toBe('comms offline_access');
    expect(grantedScope('whatever')).toBe('comms');
  });
});

describe('resourceMatches', () => {
  const base = 'https://inbox.example.com';
  it('accepts the base URL or the MCP URL, with or without a trailing slash', () => {
    expect(resourceMatches(undefined, base)).toBe(true);
    expect(resourceMatches(base + '/', base)).toBe(true);
    expect(resourceMatches(base + '/api/mcp', base)).toBe(true);
    expect(resourceMatches(base + '/api/mcp/', base)).toBe(true);
  });
  it('rejects another server', () => {
    expect(resourceMatches('https://other.example.com/api/mcp', base)).toBe(false);
  });
});

describe('clientRedirect and newSecret', () => {
  it('adds params, skipping undefined, and keeps existing query', () => {
    const u = new URL(
      clientRedirect('https://a.example/cb?x=1', { code: 'c', state: undefined, iss: 'https://i' }),
    );
    expect(u.searchParams.get('x')).toBe('1');
    expect(u.searchParams.get('code')).toBe('c');
    expect(u.searchParams.has('state')).toBe(false);
    expect(u.searchParams.get('iss')).toBe('https://i');
  });
  it('makes distinct prefixed secrets', () => {
    const a = newSecret('comms_oat_');
    expect(a.startsWith('comms_oat_')).toBe(true);
    expect(a).not.toBe(newSecret('comms_oat_'));
  });
});

describe('parseBasicAuth hardening', () => {
  it('returns null for malformed percent-encoding instead of throwing', () => {
    const header = 'Basic ' + Buffer.from('cli_%E0%A4%A:secret').toString('base64');
    expect(parseBasicAuth(header)).toBeNull();
  });
});
