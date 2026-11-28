import { describe, it, expect } from 'vitest';
import {
  TOKEN_PREFIX,
  displayPrefix,
  extractApiToken,
  generateApiToken,
  hashApiToken,
  looksLikeApiToken,
} from '../src/lib/api-token';

describe('api tokens', () => {
  it('generates prefixed, well-formed, unique tokens', () => {
    const a = generateApiToken();
    const b = generateApiToken();
    expect(a.token.startsWith(TOKEN_PREFIX)).toBe(true);
    expect(looksLikeApiToken(a.token)).toBe(true);
    expect(a.token).not.toBe(b.token);
    expect(a.hash).toBe(hashApiToken(a.token));
    expect(a.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(a.prefix).toBe(displayPrefix(a.token));
    expect(a.prefix.length).toBe(TOKEN_PREFIX.length + 6);
  });

  it('rejects malformed tokens before any lookup', () => {
    expect(looksLikeApiToken('nope')).toBe(false);
    expect(looksLikeApiToken(TOKEN_PREFIX + 'short')).toBe(false);
    expect(looksLikeApiToken(TOKEN_PREFIX + '!'.repeat(43))).toBe(false);
    expect(looksLikeApiToken('other_pat_' + 'a'.repeat(43))).toBe(false);
  });

  it('reads Bearer and X-Api-Key headers', () => {
    expect(extractApiToken(new Headers({ authorization: 'Bearer abc' }))).toBe('abc');
    expect(extractApiToken(new Headers({ authorization: 'bearer   abc  ' }))).toBe('abc');
    expect(extractApiToken(new Headers({ 'x-api-key': 'k' }))).toBe('k');
    expect(extractApiToken(new Headers({ authorization: 'Basic xyz' }))).toBeNull();
    expect(extractApiToken(new Headers())).toBeNull();
  });
});
