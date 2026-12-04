import { describe, it, expect, beforeEach, vi } from 'vitest';

// No IndexedDB under Node: every disk call fails soft, so this exercises the
// in-memory side (what the screen reads) and the rules around it.
type Cache = typeof import('../src/lib/local-cache');
let cache: Cache;

beforeEach(async () => {
  vi.resetModules();
  cache = await import('../src/lib/local-cache');
});

const row = (id: string, minutesAgo: number) => ({
  id,
  lastMessageAt: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
});
const msg = (id: string, minute: number) => ({
  id,
  createdAt: new Date(Date.UTC(2026, 11, 4, 12, minute)).toISOString(),
});

describe('local cache', () => {
  it('keeps rows written before the workspace setting is known', async () => {
    cache.rememberRows([row('a', 5)]);
    await cache.initLocalCache({ userId: 'u1', enabled: true });
    expect(cache.cachedRows().map((r) => r.id)).toEqual(['a']);
    expect(cache.localCacheEnabled()).toBe(true);
  });

  it('throws everything away when the workspace has it off', async () => {
    cache.rememberRows([row('a', 5)]);
    await cache.initLocalCache({ userId: 'u1', enabled: false });
    expect(cache.cachedRows()).toEqual([]);
    cache.rememberRows([row('b', 1)]);
    expect(cache.cachedRows()).toEqual([]);
  });

  it('lists rows newest activity first', async () => {
    await cache.initLocalCache({ userId: 'u1', enabled: true });
    cache.rememberRows([row('old', 60), row('new', 1), row('mid', 10)]);
    expect(cache.cachedRows().map((r) => r.id)).toEqual(['new', 'mid', 'old']);
  });

  it('forgets a deleted conversation and its thread', async () => {
    await cache.initLocalCache({ userId: 'u1', enabled: true });
    cache.rememberRows([row('a', 1)]);
    cache.rememberThread({
      conversationId: 'a',
      title: 'Dana',
      messages: [msg('m1', 0)],
      hasEarlier: false,
      earlierCursor: null,
    });
    cache.forgetRows(['a']);
    expect(cache.cachedRow('a')).toBeUndefined();
    expect(cache.cachedThread('a')).toBeUndefined();
  });

  it('wipes the previous person when someone else signs in', async () => {
    await cache.initLocalCache({ userId: 'u1', enabled: true });
    cache.rememberRows([row('a', 1)]);
    await cache.initLocalCache({ userId: 'u2', enabled: true });
    expect(cache.cachedRows()).toEqual([]);
  });

  it('merges new messages in time order and keeps the title', async () => {
    await cache.initLocalCache({ userId: 'u1', enabled: true });
    cache.rememberThread({
      conversationId: 'c',
      title: 'Dana',
      messages: [msg('m1', 1), msg('m3', 3)],
      hasEarlier: false,
      earlierCursor: null,
    });
    cache.mergeThreadMessages('c', [msg('m2', 2), { ...msg('m3', 3), body: 'edited' }]);
    const t = cache.cachedThread<{ id: string; body?: string }>('c')!;
    expect(t.messages.map((m) => m.id)).toEqual(['m1', 'm2', 'm3']);
    expect(t.messages[2]!.body).toBe('edited');
    expect(t.title).toBe('Dana');
  });

  it('never wedges a message above history it does not hold', async () => {
    await cache.initLocalCache({ userId: 'u1', enabled: true });
    cache.rememberThread({
      conversationId: 'c',
      title: null,
      messages: [msg('m10', 10)],
      hasEarlier: true,
      earlierCursor: 'x',
    });
    cache.mergeThreadMessages('c', [msg('m5', 5), msg('m11', 11)]);
    expect(cache.cachedThread<{ id: string }>('c')!.messages.map((m) => m.id)).toEqual([
      'm10',
      'm11',
    ]);
  });

  it('does not invent a cached thread from a patch alone', async () => {
    await cache.initLocalCache({ userId: 'u1', enabled: true });
    cache.mergeThreadMessages('never-opened', [msg('m1', 1)]);
    expect(cache.cachedThread('never-opened')).toBeUndefined();
  });

  it('clears everything on sign-out', async () => {
    await cache.initLocalCache({ userId: 'u1', enabled: true });
    cache.rememberRows([row('a', 1)]);
    await cache.clearLocalCache();
    expect(cache.cachedRows()).toEqual([]);
  });
});
