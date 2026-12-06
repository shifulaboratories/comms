/**
 * Stitching a paged thread back together on the client.
 *
 * The server sends the latest page on every render. Older pages are fetched
 * on scroll and kept here. Two things make that subtle:
 *
 * - The window slides. When new messages arrive, the page's oldest edge moves
 *   later, and rows that were on screen fall out of the server's page. They
 *   must not vanish from the screen, so everything ever seen is remembered.
 * - Rows get deleted (a cancelled scheduled send). A remembered row that is
 *   newer than the window's edge would have come back from the server if it
 *   still existed, so only remembered rows OLDER than the edge are kept.
 */

export interface HistoryRow {
  id: string;
  createdAt: Date | string;
}

const time = (r: HistoryRow) => new Date(r.createdAt).getTime();

/**
 * Remembered rows to show above the live window, oldest first.
 *
 * `edge` is the window's oldest timestamp (its cursor); null means the window
 * already reaches the start of the thread, so nothing needs carrying.
 */
export function carriedAbove<T extends HistoryRow>(
  remembered: Iterable<T>,
  window: readonly T[],
  edge: string | null,
): T[] {
  if (!edge) return [];
  const edgeAt = new Date(edge).getTime();
  const inWindow = new Set(window.map((m) => m.id));
  const out: T[] = [];
  for (const m of remembered) {
    if (!inWindow.has(m.id) && time(m) < edgeAt) out.push(m);
  }
  return out.sort((a, b) => time(a) - time(b));
}

/**
 * The cursor to ask for the next older page with: the oldest edge reached so
 * far, whether by the live window or by pages already loaded.
 */
export function oldestCursor(...cursors: (string | null | undefined)[]): string | null {
  let best: string | null = null;
  for (const c of cursors) {
    if (!c) continue;
    if (best === null || new Date(c).getTime() < new Date(best).getTime()) best = c;
  }
  return best;
}
