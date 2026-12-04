import { describe, it, expect } from 'vitest';
import { carriedAbove, oldestCursor } from '../src/lib/thread-history';

const row = (id: string, minute: number) => ({
  id,
  createdAt: new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString(),
});
const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString();

describe('carriedAbove', () => {
  it('carries nothing when the window reaches the start', () => {
    expect(carriedAbove([row('a', 1)], [row('b', 2)], null)).toEqual([]);
  });

  it('keeps rows that slid out of the window when new ones arrived', () => {
    const remembered = [row('a', 1), row('b', 2), row('c', 3)];
    const window = [row('c', 3), row('d', 4)];
    expect(carriedAbove(remembered, window, at(3)).map((r) => r.id)).toEqual(['a', 'b']);
  });

  it('drops a remembered row inside the window that the server no longer sends', () => {
    // 'x' was deleted: it's newer than the edge, so the server would have sent it.
    const remembered = [row('a', 1), row('x', 5)];
    const window = [row('c', 3), row('d', 6)];
    expect(carriedAbove(remembered, window, at(3)).map((r) => r.id)).toEqual(['a']);
  });

  it('sorts oldest first and never duplicates a window row', () => {
    const remembered = [row('b', 2), row('a', 1), row('c', 3)];
    expect(carriedAbove(remembered, [row('c', 3)], at(3)).map((r) => r.id)).toEqual(['a', 'b']);
  });
});

describe('oldestCursor', () => {
  it('picks the earliest and ignores missing ones', () => {
    expect(oldestCursor(null, at(5), undefined, at(2))).toBe(at(2));
    expect(oldestCursor(null, undefined)).toBeNull();
  });
});
