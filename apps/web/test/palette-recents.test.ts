import { describe, it, expect } from 'vitest';
import { pushRecent, withRecentsFirst } from '../src/lib/palette-recents';

describe('pushRecent', () => {
  it('moves a command to the front without duplicating it', () => {
    expect(pushRecent(['a', 'b', 'c'], 'b')).toEqual(['b', 'a', 'c']);
  });

  it('caps the history', () => {
    expect(pushRecent(['a', 'b', 'c'], 'd', 3)).toEqual(['d', 'a', 'b']);
  });
});

describe('withRecentsFirst', () => {
  const items = [{ id: 'inbox' }, { id: 'close' }, { id: 'snooze' }, { id: 'tag' }];

  it('puts recents first in recency order, then the rest in their order', () => {
    expect(withRecentsFirst(items, ['tag', 'close']).map((i) => i.id)).toEqual([
      'tag',
      'close',
      'inbox',
      'snooze',
    ]);
  });

  it('skips recents that no longer exist', () => {
    expect(withRecentsFirst(items, ['macro-deleted', 'snooze']).map((i) => i.id)).toEqual([
      'snooze',
      'inbox',
      'close',
      'tag',
    ]);
  });
});
