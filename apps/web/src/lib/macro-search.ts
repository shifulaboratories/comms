/**
 * Ranking for the composer's `/` macro picker.
 *
 * Speed comes from the first row being right: an exact shortcut beats a
 * shortcut prefix, which beats a name that starts with what was typed, which
 * beats a match anywhere. Ties go to the macro the team uses most, so with
 * nothing typed the picker opens on the macros people actually reach for.
 */

export interface RankableMacro {
  name: string;
  body: string;
  shortcut: string | null;
  usageCount?: number;
}

export const MACRO_PICKER_LIMIT = 8;

function score(m: RankableMacro, q: string): number {
  const shortcut = (m.shortcut ?? '').toLowerCase().replace(/^\//, '');
  const name = m.name.toLowerCase();
  if (shortcut && shortcut === q) return 100;
  if (shortcut && shortcut.startsWith(q)) return 80;
  if (name.startsWith(q)) return 60;
  if (name.split(/[^a-z0-9]+/).some((w) => w.startsWith(q))) return 50;
  if (shortcut.includes(q) || name.includes(q)) return 30;
  if (m.body.toLowerCase().includes(q)) return 10;
  return 0;
}

export function rankMacros<T extends RankableMacro>(
  macros: T[],
  query: string,
  limit = MACRO_PICKER_LIMIT,
): T[] {
  const q = query.trim().toLowerCase();
  return macros
    .map((m, i) => ({ m, i, s: q ? score(m, q) : 1 }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || (b.m.usageCount ?? 0) - (a.m.usageCount ?? 0) || a.i - b.i)
    .slice(0, limit)
    .map((x) => x.m);
}
