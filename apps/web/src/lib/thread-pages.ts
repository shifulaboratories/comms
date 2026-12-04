'use client';

import type { ThreadPageData } from '@/components/inbox/thread-view';
import type { ThreadMessage } from '@/components/inbox/message-thread';
import { fetchThreadPage } from '@/server/actions/thread';
import { knownRow } from '@/lib/live-store';
import { cachedThread, rememberThreadPage } from '@/lib/local-cache';

/**
 * Screen data for conversations, so the inbox can open one without a page
 * render: in memory for this tab, on disk through the local copy.
 *
 * A thread drawn from here is current where it matters at once (its
 * messages and list row come from the realtime-fed copies) and the rest of
 * it (details, drafts, the person card) is refreshed behind it when older
 * than `FRESH_MS`.
 */

export const FRESH_MS = 30_000;
const MAX_IN_MEMORY = 100;

interface Entry {
  data: ThreadPageData;
  at: number;
}

const pages = new Map<string, Entry>();
const inFlight = new Map<string, Promise<void>>();

/** Keep a thread's screen data, as the server just produced it. */
export function rememberPage(data: ThreadPageData, at = Date.now()): void {
  pages.delete(data.conversationId);
  pages.set(data.conversationId, { data, at });
  // Map order is insertion order: the first key is the least recently kept.
  if (pages.size > MAX_IN_MEMORY) pages.delete(pages.keys().next().value!);
  const { messages, hasEarlier, earlierCursor } = data.shell;
  rememberThreadPage(data.conversationId, withoutMessages(data), {
    at,
    title: data.name,
    messages: messages ?? [],
    hasEarlier: hasEarlier ?? false,
    earlierCursor: earlierCursor ?? null,
  });
}

/**
 * The thread as it should draw now: stored screen data, with the freshest
 * messages this device holds and the list row's status laid over it.
 */
export function pageFor(conversationId: string): Entry | undefined {
  const local = cachedThread<ThreadMessage>(conversationId);
  const mem = pages.get(conversationId);
  const entry: Entry | undefined =
    mem ??
    (local?.page ? { data: local.page as ThreadPageData, at: local.pageAt ?? 0 } : undefined);
  if (!entry) return undefined;
  const row = knownRow<{ id: string; status?: string; mutedAt?: unknown }>(conversationId);
  return {
    at: entry.at,
    data: {
      ...entry.data,
      status: row?.status ?? entry.data.status,
      muted: row ? Boolean(row.mutedAt) : entry.data.muted,
      shell: local
        ? {
            ...entry.data.shell,
            messages: local.messages,
            hasEarlier: local.hasEarlier,
            earlierCursor: local.earlierCursor,
          }
        : entry.data.shell,
    },
  };
}

export function hasPage(conversationId: string): boolean {
  return pages.has(conversationId) || Boolean(cachedThread(conversationId)?.page);
}

/** Fetch a thread's screen data unless a fresh copy is already here. */
export function warmPage(conversationId: string, maxAge = FRESH_MS): Promise<void> {
  const have = pages.get(conversationId);
  if (have && Date.now() - have.at < maxAge) return Promise.resolve();
  let p = inFlight.get(conversationId);
  if (!p) {
    const started = Date.now();
    p = fetchThreadPage(conversationId)
      .then((data) => {
        if (data) rememberPage(data, started);
      })
      .catch(() => {})
      .finally(() => inFlight.delete(conversationId));
    inFlight.set(conversationId, p);
  }
  return p;
}

function withoutMessages(data: ThreadPageData): ThreadPageData {
  return { ...data, shell: { ...data.shell, messages: [] } };
}
