import { describe, it, expect } from 'vitest';
import { cheatSheetGroups, composerRows } from '../src/lib/cheat-sheet';
import { KEY_ACTIONS, PRESETS, findConflicts, resolveKeymap } from '../src/lib/keymap';

const keymap = resolveKeymap(null);
const ids = (filter: string, km = keymap) =>
  cheatSheetGroups(km, filter).flatMap((g) => g.actions.map((a) => a.id));

describe('cheatSheetGroups', () => {
  it('shows every action, with the nine folders folded into one row', () => {
    const all = ids('');
    expect(all).toContain('go.folder1');
    expect(all).not.toContain('go.folder2');
    expect(all.length).toBe(KEY_ACTIONS.length - 8);
  });

  it('filters by label', () => {
    expect(ids('snooz')).toEqual(['conversation.snooze', 'go.snoozed']);
  });

  it('filters by the key itself, in the user’s preset', () => {
    expect(ids('h', resolveKeymap({ preset: 'superhuman' }))).toContain('conversation.snooze');
    expect(ids('g i')).toContain('go.inbox');
  });

  it('finds every go-to sequence from its first key', () => {
    const g = ids('g');
    expect(g).toEqual(expect.arrayContaining(['go.inbox', 'go.mine', 'go.snoozed', 'go.focus']));
  });

  it('drops groups with nothing left in them', () => {
    expect(cheatSheetGroups(keymap, 'zzzz')).toEqual([]);
  });
});

describe('composerRows', () => {
  it('follows the Enter-sends preference', () => {
    const send = (enterSends: boolean) =>
      composerRows(enterSends).find((r) => r.label === 'Send')!.keys;
    expect(send(true)).toEqual(['↵']);
    expect(send(false)).toEqual(['mod', '↵']);
  });

  it('filters too', () => {
    expect(composerRows(true, 'macro').map((r) => r.label)).toEqual(['Macros (type to filter)']);
  });
});

describe('new jump-to shortcuts', () => {
  it('bind g s and g f in every preset without colliding', () => {
    for (const preset of Object.values(PRESETS)) {
      expect(preset.keymap['go.snoozed']).toEqual(['g s']);
      expect(preset.keymap['go.focus']).toEqual(['g f']);
      expect(findConflicts(preset.keymap)).toEqual([]);
    }
  });
});
