/**
 * The command palette remembers what you ran last, so the command you repeat
 * all morning is the first row the moment ⌘K opens — before typing anything.
 * Stored per browser; it is a convenience, never a source of truth.
 */

export const PALETTE_RECENTS_KEY = 'comms:palette-recent';
export const PALETTE_RECENTS_MAX = 5;

/** Move `id` to the front, de-duplicated and capped. */
export function pushRecent(recent: string[], id: string, max = PALETTE_RECENTS_MAX): string[] {
  return [id, ...recent.filter((r) => r !== id)].slice(0, max);
}

/**
 * Put remembered commands first, in recency order, followed by everything
 * else in its own order. Recents that no longer exist (a deleted macro, a
 * thread command with no thread open) are skipped.
 */
export function withRecentsFirst<T extends { id: string }>(items: T[], recent: string[]): T[] {
  const byId = new Map(items.map((i) => [i.id, i]));
  const head = recent.map((id) => byId.get(id)).filter((i): i is T => Boolean(i));
  const seen = new Set(head.map((i) => i.id));
  return [...head, ...items.filter((i) => !seen.has(i.id))];
}

export function readRecents(): string[] {
  try {
    const raw = globalThis.localStorage?.getItem(PALETTE_RECENTS_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function rememberRecent(id: string): void {
  try {
    globalThis.localStorage?.setItem(
      PALETTE_RECENTS_KEY,
      JSON.stringify(pushRecent(readRecents(), id)),
    );
  } catch {
    // Private mode or a full quota: the palette still works, it just forgets.
  }
}
