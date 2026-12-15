import { matchesLabel } from './palette-match';
import {
  KEY_ACTIONS,
  formatBinding,
  type KeyActionGroup,
  type KeyActionMeta,
  type Keymap,
} from './keymap';

/**
 * What the `?` cheat sheet lists, filtered by what was typed in its search
 * box. A row matches on its label, its hint, or the keys themselves ("g"
 * finds every go-to sequence, "h" finds whatever h does in your preset).
 */
export function cheatSheetGroups(
  keymap: Keymap,
  filter = '',
): { group: KeyActionGroup; actions: KeyActionMeta[] }[] {
  const q = filter.trim().toLowerCase();
  const out = new Map<KeyActionGroup, KeyActionMeta[]>();
  for (const action of KEY_ACTIONS) {
    // Nine folder rows would bury everything else: show the first as the
    // pattern for all of them.
    if (action.id.startsWith('go.folder') && action.id !== 'go.folder1') continue;
    const shown =
      action.id === 'go.folder1' ? { ...action, label: 'Folder 1 to 9 (by number)' } : action;
    if (q && !rowMatches(shown, keymap[action.id] ?? [], q)) continue;
    out.set(action.group, [...(out.get(action.group) ?? []), shown]);
  }
  return [...out].map(([group, actions]) => ({ group, actions }));
}

function rowMatches(action: KeyActionMeta, bindings: string[], q: string): boolean {
  if (matchesLabel(action.label, q) || matchesLabel(action.hint ?? '', q)) return true;
  // Match the keys as typed ("g i") and as shown ("⌘K" → "k").
  return bindings.some(
    (b) =>
      b === q ||
      b.startsWith(`${q} `) ||
      formatBinding(b, false)
        .map((c) => c.join('+'))
        .join(' ')
        .toLowerCase() === q,
  );
}

export interface ComposerRow {
  label: string;
  /** Display tokens; `mod` renders as ⌘ or Ctrl. */
  keys: string[];
}

/** Composer keys, which follow the "Enter sends" preference. */
export function composerRows(enterSends: boolean, filter = ''): ComposerRow[] {
  const rows: ComposerRow[] = [
    { label: 'Macros (type to filter)', keys: ['/'] },
    { label: 'Accept AI suggestion', keys: ['⇥'] },
    { label: 'Send', keys: enterSends ? ['↵'] : ['mod', '↵'] },
    { label: 'New line', keys: enterSends ? ['⇧', '↵'] : ['↵'] },
  ];
  const q = filter.trim();
  return q ? rows.filter((r) => matchesLabel(r.label, q) || r.keys.includes(q)) : rows;
}
