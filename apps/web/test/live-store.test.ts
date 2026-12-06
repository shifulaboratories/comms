import { describe, it, expect } from 'vitest';
import { applyLivePatch, knownRow, patchRow, rememberBaseline } from '../src/lib/live-store';

describe('live store', () => {
  it('prefers a patch over the baseline, and the baseline when there is none', () => {
    rememberBaseline([{ id: 'c1', updatedAt: '2026-01-01T00:00:00Z' }]);
    expect(knownRow('c1')).toEqual({ id: 'c1', updatedAt: '2026-01-01T00:00:00Z' });
    applyLivePatch({ rows: [{ id: 'c1', updatedAt: '2026-01-02T00:00:00Z' }] });
    expect(knownRow<{ id: string; updatedAt: string }>('c1')?.updatedAt).toBe(
      '2026-01-02T00:00:00Z',
    );
  });

  it('applies a local edit on top of the latest copy', () => {
    rememberBaseline([{ id: 'c2', unreadCount: 3 } as never]);
    patchRow<{ id: string; unreadCount: number }>('c2', (r) => ({ ...r, unreadCount: 0 }));
    expect(knownRow<{ id: string; unreadCount: number }>('c2')?.unreadCount).toBe(0);
  });

  it('ignores a local edit for a row it has never seen', () => {
    patchRow('nope', (r) => ({ ...r, x: 1 }));
    expect(knownRow('nope')).toBeUndefined();
  });
});
