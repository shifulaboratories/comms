import { describe, it, expect, beforeEach, vi } from 'vitest';

// Triage made offline: kept in order, replayed in order, never lost.
const calls: string[] = [];
let reachable = true;
const refuse = new Set<string>();

function act(name: string) {
  return async () => {
    if (!reachable) throw new TypeError('Failed to fetch');
    calls.push(name);
    return refuse.has(name) ? { ok: false as const, error: `no ${name}` } : { ok: true as const };
  };
}

vi.mock('@/server/actions/inbox', () => ({
  updateConversation: (i: { id: string; status?: string }) => act(`update:${i.id}:${i.status}`)(),
  bulkUpdateConversations: (ids: string[]) => act(`bulk:${ids.join(',')}`)(),
  toggleTag: (id: string, tag: string, on?: boolean) => act(`tag:${id}:${tag}:${on}`)(),
  setMuted: (id: string, m: boolean) => act(`mute:${id}:${m}`)(),
  markRead: (id: string) => act(`read:${id}`)(),
}));
const disk = new Map<string, unknown>();
vi.mock('@/lib/local-db', () => ({
  getAll: async () => new Map(disk),
  putMany: async (_s: string, puts: [string, unknown][], dels: string[] = []) => {
    for (const [k, v] of puts) disk.set(k, v);
    for (const k of dels) disk.delete(k);
    return true;
  },
}));
vi.mock('@/lib/local-cache', () => ({ localCacheEnabled: () => true }));
vi.mock('@/lib/local-sync', () => ({ catchUp: async () => ({ status: 'ok', changed: [] }) }));
const toasts: string[] = [];
vi.mock('sonner', () => ({
  toast: Object.assign((m: string) => toasts.push(m), {
    success: (m: string) => toasts.push(m),
    error: (m: string) => toasts.push(m),
  }),
}));

type Q = typeof import('../src/lib/offline-queue');
let q: Q;
const nav = { onLine: true };

beforeEach(async () => {
  vi.resetModules();
  calls.length = 0;
  toasts.length = 0;
  disk.clear();
  refuse.clear();
  reachable = true;
  nav.onLine = true;
  vi.stubGlobal('navigator', nav);
  vi.stubGlobal('window', { dispatchEvent: () => true });
  q = await import('../src/lib/offline-queue');
});

describe('offline queue', () => {
  it('runs straight through while online', async () => {
    const res = await q.updateConversation({ id: 'a', status: 'closed' });
    expect(res).toEqual({ ok: true });
    expect(calls).toEqual(['update:a:closed']);
    expect(disk.size).toBe(0);
  });

  it('keeps changes made offline and replays them in order', async () => {
    nav.onLine = false;
    reachable = false;
    expect(await q.updateConversation({ id: 'a', status: 'closed' })).toMatchObject({
      queued: true,
    });
    await q.toggleTag('a', 't1', true);
    await q.setMuted('b', true);
    await q.updateConversation({ id: 'a', status: 'open' }); // the undo
    expect(calls).toEqual([]);
    expect(disk.size).toBe(4);

    nav.onLine = true;
    reachable = true;
    await q.replayQueue();
    expect(calls).toEqual(['update:a:closed', 'tag:a:t1:true', 'mute:b:true', 'update:a:open']);
    expect(disk.size).toBe(0);
    expect(toasts).toContain('Synced 4 changes made offline');
  });

  it('queues a change whose request never reached the server', async () => {
    reachable = false;
    expect(await q.setMuted('a', true)).toMatchObject({ ok: true, queued: true });
    reachable = true;
    await q.replayQueue();
    expect(calls).toEqual(['mute:a:true']);
  });

  it('lines up behind anything still waiting, even once back online', async () => {
    nav.onLine = false;
    await q.updateConversation({ id: 'a', status: 'closed' });
    nav.onLine = true;
    await q.updateConversation({ id: 'b', status: 'closed' });
    await q.replayQueue();
    expect(calls).toEqual(['update:a:closed', 'update:b:closed']);
  });

  it('stops when the connection drops mid-replay and keeps the rest', async () => {
    nav.onLine = false;
    await q.updateConversation({ id: 'a', status: 'closed' });
    await q.updateConversation({ id: 'b', status: 'closed' });
    nav.onLine = true;
    reachable = false;
    await q.replayQueue();
    expect(calls).toEqual([]);
    expect(disk.size).toBe(2);
  });

  it('drops a change the server refuses and says so', async () => {
    nav.onLine = false;
    await q.updateConversation({ id: 'gone', status: 'closed' });
    await q.updateConversation({ id: 'b', status: 'closed' });
    refuse.add('update:gone:closed');
    nav.onLine = true;
    await q.replayQueue();
    expect(calls).toEqual(['update:gone:closed', 'update:b:closed']);
    expect(toasts).toContain("1 offline change couldn't be applied");
    expect(disk.size).toBe(0);
  });

  it('sends reads made offline without counting them as changes', async () => {
    nav.onLine = false;
    await q.markRead('a');
    await q.updateConversation({ id: 'a', status: 'closed' });
    nav.onLine = true;
    await q.replayQueue();
    expect(calls).toEqual(['read:a', 'update:a:closed']);
    expect(toasts).toContain('Synced 1 change made offline');
  });

  it('picks up what a previous visit left on disk', async () => {
    nav.onLine = false;
    await q.updateConversation({ id: 'a', status: 'closed' });
    vi.resetModules();
    q = await import('../src/lib/offline-queue');
    nav.onLine = true;
    await q.loadQueue();
    await q.replayQueue();
    expect(calls).toEqual(['update:a:closed']);
  });
});
