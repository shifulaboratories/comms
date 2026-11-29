import { describe, expect, it } from 'vitest';
import {
  HEALTH_STALE_MS,
  connectionDisplayName,
  describeFailover,
  isHealthy,
  rankConnections,
  sameNumber,
  type RoutableConnection,
} from '../src/routing.js';

const NOW = Date.parse('2026-11-29T12:00:00Z');
const fresh = new Date(NOW - 30_000);

function conn(
  id: string,
  over: Partial<RoutableConnection & { label: string | null; serverUrl: string }> = {},
) {
  return {
    id,
    status: 'connected',
    lastHeartbeatAt: fresh,
    priority: 0,
    address: null as string | null,
    paused: false,
    label: null as string | null,
    serverUrl: `https://${id}.example.com`,
    ...over,
  };
}

describe('isHealthy', () => {
  it('needs a connected status and a recent heartbeat', () => {
    expect(isHealthy(conn('a'), NOW)).toBe(true);
    expect(isHealthy(conn('a', { status: 'error' }), NOW)).toBe(false);
    expect(isHealthy(conn('a', { lastHeartbeatAt: null }), NOW)).toBe(false);
    expect(
      isHealthy(conn('a', { lastHeartbeatAt: new Date(NOW - HEALTH_STALE_MS - 1) }), NOW),
    ).toBe(false);
  });

  it('treats a paused Mac as unavailable', () => {
    expect(isHealthy(conn('a', { paused: true }), NOW)).toBe(false);
  });
});

describe('sameNumber', () => {
  it('matches phone numbers regardless of formatting', () => {
    expect(
      sameNumber(
        conn('a', { address: '+1 (555) 123-4567' }),
        conn('b', { address: '+15551234567' }),
      ),
    ).toBe(true);
  });

  it('matches emails case-insensitively', () => {
    expect(
      sameNumber(conn('a', { address: 'Team@Acme.com' }), conn('b', { address: 'team@acme.com' })),
    ).toBe(true);
  });

  it('never assumes two unknown addresses are the same number', () => {
    expect(sameNumber(conn('a'), conn('b'))).toBe(false);
  });
});

describe('rankConnections', () => {
  it('returns the only Mac unchanged, healthy or not (single-Mac installs behave as before)', () => {
    const down = conn('a', { status: 'error' });
    const r = rankConnections([down], { now: NOW });
    expect(r.candidates.map((c) => c.id)).toEqual(['a']);
    expect(r.allDown).toBe(true);
    expect(r.failedOver).toBe(false);
  });

  it('uses the primary while it is healthy', () => {
    const r = rankConnections(
      [conn('b', { priority: 1, address: '+15551234567' }), conn('a', { address: '+15551234567' })],
      { now: NOW },
    );
    expect(r.candidates.map((c) => c.id)).toEqual(['a', 'b']);
    expect(r.failedOver).toBe(false);
  });

  it('fails over to a backup Mac on the same number', () => {
    const r = rankConnections(
      [
        conn('a', { address: '+15551234567', status: 'error' }),
        conn('b', { priority: 1, address: '+15551234567' }),
      ],
      { now: NOW },
    );
    expect(r.candidates.map((c) => c.id)).toEqual(['b']);
    expect(r.failedOver).toBe(true);
    expect(r.changesNumber).toBe(false);
  });

  it('goes back to the primary once it recovers, even if the conversation was pinned to the backup', () => {
    const r = rankConnections(
      [conn('a', { address: '+15551234567' }), conn('b', { priority: 1, address: '+15551234567' })],
      { now: NOW, preferredId: 'b' },
    );
    expect(r.candidates[0]!.id).toBe('a');
  });

  it('keeps a conversation on the number it arrived on in a pool', () => {
    const r = rankConnections(
      [conn('a', { address: '+15550000001' }), conn('b', { priority: 1, address: '+15550000002' })],
      { now: NOW, preferredId: 'b', acrossNumbers: true },
    );
    expect(r.candidates.map((c) => c.id)).toEqual(['b', 'a']);
    expect(r.failedOver).toBe(false);
  });

  it('does not change numbers unless the inbox allows it', () => {
    const pool = [
      conn('a', { address: '+15550000001', status: 'error' }),
      conn('b', { priority: 1, address: '+15550000002' }),
    ];
    const off = rankConnections(pool, { now: NOW, preferredId: 'a' });
    expect(off.candidates.map((c) => c.id)).toEqual(['a']);
    expect(off.allDown).toBe(true);

    const on = rankConnections(pool, { now: NOW, preferredId: 'a', acrossNumbers: true });
    expect(on.candidates.map((c) => c.id)).toEqual(['b']);
    expect(on.changesNumber).toBe(true);
  });

  it('never moves a group chat to a different number', () => {
    const r = rankConnections(
      [
        conn('a', { address: '+15550000001', status: 'error' }),
        conn('b', { priority: 1, address: '+15550000002' }),
      ],
      { now: NOW, preferredId: 'a', acrossNumbers: true, isGroup: true },
    );
    expect(r.candidates.map((c) => c.id)).toEqual(['a']);
    expect(r.allDown).toBe(true);
  });

  it('skips a paused primary when a backup is up', () => {
    const r = rankConnections(
      [
        conn('a', { address: '+15551234567', paused: true }),
        conn('b', { priority: 1, address: '+15551234567' }),
      ],
      { now: NOW },
    );
    expect(r.candidates.map((c) => c.id)).toEqual(['b']);
  });

  it('falls back to the primary when the preferred Mac was removed', () => {
    const r = rankConnections([conn('a'), conn('b', { priority: 1 })], {
      now: NOW,
      preferredId: 'gone',
    });
    expect(r.home?.id).toBe('a');
  });

  it('returns nothing for an inbox with no Macs', () => {
    expect(rankConnections([], { now: NOW }).candidates).toEqual([]);
  });
});

describe('describeFailover', () => {
  it('names the same-number backup that took over', () => {
    const a = conn('a', { address: '+15551234567', status: 'error' });
    const b = conn('b', { address: '+15551234567', label: 'Office Mac mini' });
    expect(describeFailover(a, [a, b], { now: NOW })).toMatch(/Office Mac mini on the same number/);
  });

  it('says replies are queued when nothing else is up', () => {
    const a = conn('a', { status: 'error' });
    const b = conn('b', { status: 'error' });
    expect(describeFailover(a, [a, b], { now: NOW })).toMatch(/queued/);
  });

  it('explains that cross-number failover is off', () => {
    const a = conn('a', { address: '+15550000001', status: 'error' });
    const b = conn('b', { address: '+15550000002' });
    expect(describeFailover(a, [a, b], { now: NOW })).toMatch(/failover across numbers is off/);
    expect(describeFailover(a, [a, b], { now: NOW, acrossNumbers: true })).toMatch(
      /different number/,
    );
  });
});

describe('connectionDisplayName', () => {
  it('prefers the label, then the server host', () => {
    expect(connectionDisplayName({ label: 'Studio Mac', serverUrl: 'https://x.dev' })).toBe(
      'Studio Mac',
    );
    expect(connectionDisplayName({ label: ' ', serverUrl: 'https://bb.acme.dev:1234/' })).toBe(
      'bb.acme.dev:1234',
    );
  });
});
