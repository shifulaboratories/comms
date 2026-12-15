import { describe, it, expect } from 'vitest';
import { clientIp, hitRateLimit, type RateLimitStore } from '../src/ratelimit';
import { secretsMatch } from '../src/crypto';

/** In-memory stand-in for the Redis script: counts per key, fixed TTL. */
function fakeStore(): RateLimitStore & { counts: Map<string, number> } {
  const counts = new Map<string, number>();
  return {
    counts,
    async eval(_script, _n, key, window) {
      const n = (counts.get(key!) ?? 0) + 1;
      counts.set(key!, n);
      return [n, Number(window)];
    },
  };
}

describe('hitRateLimit', () => {
  it('allows up to the limit, then refuses with a retry time', async () => {
    const store = fakeStore();
    const opts = { limit: 3, windowSeconds: 60, store };
    for (let i = 0; i < 3; i++)
      expect((await hitRateLimit('t', 'a@b.co', opts)).allowed).toBe(true);
    const fourth = await hitRateLimit('t', 'a@b.co', opts);
    expect(fourth).toEqual({ allowed: false, remaining: 0, retryAfterSeconds: 60 });
  });

  it('counts subjects separately and case-insensitively', async () => {
    const store = fakeStore();
    const opts = { limit: 1, windowSeconds: 60, store };
    expect((await hitRateLimit('t', 'A@b.co', opts)).allowed).toBe(true);
    expect((await hitRateLimit('t', 'a@B.co', opts)).allowed).toBe(false);
    expect((await hitRateLimit('t', 'c@d.co', opts)).allowed).toBe(true);
  });

  it('fails open when the store is down', async () => {
    const store: RateLimitStore = {
      eval: async () => {
        throw new Error('ECONNREFUSED');
      },
    };
    expect((await hitRateLimit('t', 'x', { limit: 1, windowSeconds: 60, store })).allowed).toBe(
      true,
    );
  });
});

describe('clientIp', () => {
  it('takes the last X-Forwarded-For hop, which the client cannot forge', () => {
    expect(clientIp(new Headers({ 'x-forwarded-for': '1.2.3.4, 9.9.9.9' }))).toBe('9.9.9.9');
  });
  it('falls back to X-Real-IP, then a shared bucket', () => {
    expect(clientIp(new Headers({ 'x-real-ip': '5.6.7.8' }))).toBe('5.6.7.8');
    expect(clientIp(new Headers())).toBe('unknown');
  });
});

describe('secretsMatch', () => {
  it('matches equal secrets only', () => {
    expect(secretsMatch('s3cret', 's3cret')).toBe(true);
    expect(secretsMatch('s3cret', 's3cres')).toBe(false);
    expect(secretsMatch('s3cret', 's3cret-longer')).toBe(false);
  });
  it('never matches a missing or empty secret', () => {
    expect(secretsMatch(null, null)).toBe(false);
    expect(secretsMatch('', '')).toBe(false);
    expect(secretsMatch('x', undefined)).toBe(false);
  });
});
