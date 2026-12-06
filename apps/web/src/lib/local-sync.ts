'use client';

import { changesSince, type LiveDelta } from '@/server/actions/live';
import { applyLivePatch } from '@/lib/live-store';
import {
  cachedRows,
  cachedThreadIds,
  forgetRows,
  localWatermark,
  mergeThreadMessages,
  rememberCounts,
  rememberRows,
  setLocalWatermark,
} from '@/lib/local-cache';

/**
 * Keeping the local copy in step with the server.
 *
 * While the realtime stream is up, every patch it brings is written through
 * here. When the stream was down (a sleeping laptop, a server restart, a tab
 * left in the background), one `changesSince` call brings back everything
 * that moved since the last catch-up instead of re-rendering the page.
 */

let watermark: string | null = null;
let inFlight: Promise<CatchUp> | null = null;

export interface CatchUp {
  status: 'ok' | 'too-much' | 'failed';
  /** Conversations whose row changed. */
  changed: string[];
}

/** Write a realtime patch (or a catch-up) through to the local copy. */
export function persistDelta(delta: Partial<LiveDelta>): void {
  if (delta.rows?.length) rememberRows(delta.rows);
  if (delta.gone?.length) forgetRows(delta.gone);
  for (const [conversationId, list] of Object.entries(delta.messages ?? {})) {
    mergeThreadMessages(conversationId, list);
  }
  if (delta.counts) rememberCounts(delta.counts);
}

/**
 * Bring the screen and the local copy up to date with one call. Its status is
 * `too-much` when more changed than one call carries (re-render instead).
 *
 * `checkGone` also asks which cached rows were deleted meanwhile; worth it
 * once per page load, not on every reconnect.
 */
export function catchUp(opts: { checkGone?: boolean } = {}): Promise<CatchUp> {
  inFlight ??= (async (): Promise<CatchUp> => {
    try {
      const since = watermark ?? localWatermark();
      const res = await changesSince({
        since,
        threadIds: cachedThreadIds(),
        checkIds: opts.checkGone ? cachedRows().map((r) => r.id) : undefined,
      });
      applyLivePatch(res);
      persistDelta(res);
      watermark = res.serverNow;
      setLocalWatermark(res.serverNow);
      return { status: res.more ? 'too-much' : 'ok', changed: res.rows.map((r) => r.id) };
    } catch {
      return { status: 'failed', changed: [] };
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}
