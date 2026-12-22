'use client';

import { createContext, useCallback, useContext, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { liveDelta } from '@/server/actions/live';
import { applyLivePatch, knownRow } from '@/lib/live-store';
import { desktopAlertsEnabled, pickAlerts, showDesktopAlert } from '@/lib/desktop-notify';
import { catchUp, persistDelta } from '@/lib/local-sync';
import { replayQueue } from '@/lib/offline-queue';
import type { ConversationListItem } from '@/server/queries';

export type RealtimeEvent = {
  type: string;
  conversationId?: string;
  inboxId?: string;
  messageId?: string;
  userId?: string;
  userName?: string;
  state?: 'viewing' | 'typing' | 'left';
  [key: string]: unknown;
};

type Handler = (e: RealtimeEvent) => void;

interface RealtimeContext {
  subscribe: (h: Handler) => () => void;
  currentUser: { id: string; name: string | null; image: string | null };
}

const Ctx = createContext<RealtimeContext | null>(null);

/**
 * Events that used to re-render every server component on the page. Now they
 * name what changed, and `liveDelta` fetches just that.
 */
const PATCH_EVENTS = new Set([
  'message.created',
  'message.updated',
  'conversation.created',
  'conversation.updated',
]);

/** Gather a burst of events into one fetch. */
const BATCH_MS = 150;

/**
 * The fields the open conversation's header and side panel draw from. A
 * change in any of them still re-renders the page (a teammate assigned it,
 * the AI wrote a summary); a new message alone does not.
 */
function headerFingerprint(row: ConversationListItem | undefined): string | null {
  if (!row) return null;
  return JSON.stringify([
    row.status,
    row.priority,
    row.assigneeId,
    row.mutedAt,
    row.snoozedUntil,
    row.followUpAt,
    row.title,
    row.slaBreachedAt,
    row.nextResponseDueAt,
    row.contactId,
    row.tags?.map((t) => t.tag.id).sort(),
    row.metadata,
  ]);
}

/** The conversation on screen, in the inbox or in Focus. */
function openConversationId(): string | null {
  const { pathname, search } = window.location;
  if (pathname.startsWith('/inbox/')) return pathname.split('/')[2] ?? null;
  if (pathname.startsWith('/focus')) return new URLSearchParams(search).get('c');
  return null;
}

/**
 * Single SSE connection for the whole app. Components subscribe via
 * `useRealtime`. Data-changing events are batched and turned into a targeted
 * fetch whose rows are patched into the live store (see `lib/live-store`):
 * the list, sidebar and open thread update without re-rendering the page.
 * Only what can't be patched (connection status, the open conversation's
 * own header changing) still falls back to a throttled `router.refresh()`.
 */
export function RealtimeProvider({
  currentUser,
  children,
}: {
  currentUser: { id: string; name: string | null; image: string | null };
  children: React.ReactNode;
}) {
  const router = useRouter();
  const handlers = useRef(new Set<Handler>());
  const refreshPending = useRef(false);

  useEffect(() => {
    const refresh = () => {
      if (refreshPending.current) return;
      refreshPending.current = true;
      setTimeout(() => {
        refreshPending.current = false;
        router.refresh();
      }, 400);
    };

    let conversationIds = new Set<string>();
    let messageIds = new Set<string>();
    let createdIds = new Set<string>();
    let timer: ReturnType<typeof setTimeout> | null = null;
    let inFlight = false;

    const flush = async () => {
      timer = null;
      if (inFlight) {
        // One fetch at a time; whatever arrived meanwhile goes next.
        timer = setTimeout(flush, BATCH_MS);
        return;
      }
      const ids = Array.from(conversationIds);
      const msgs = Array.from(messageIds);
      const created = createdIds;
      conversationIds = new Set();
      messageIds = new Set();
      createdIds = new Set();
      if (ids.length === 0 && msgs.length === 0) return;

      const open = openConversationId();
      const before = open && ids.includes(open) ? headerFingerprint(knownRow(open)) : null;
      inFlight = true;
      try {
        const delta = await liveDelta({ conversationIds: ids, messageIds: msgs });
        applyLivePatch(delta);
        persistDelta(delta);
        if (created.size && desktopAlertsEnabled()) {
          // A thread on screen in a focused window needs no alert; in a
          // background tab or a minimised app it does.
          const watching = document.hasFocus() ? open : null;
          for (const alert of pickAlerts({
            rows: delta.rows,
            messages: delta.messages,
            createdIds: created,
            userId: currentUser.id,
            watching,
          })) {
            void showDesktopAlert(alert);
          }
        }
        // Pages other than the inbox (Scheduled, People, Reports) read their
        // own server data, so they still re-render to stay current.
        const path = window.location.pathname;
        if (!path.startsWith('/inbox') && !path.startsWith('/focus')) refresh();
        if (open && ids.includes(open)) {
          const after = headerFingerprint(delta.rows.find((r) => r.id === open));
          // A message that was asked for and isn't there was withdrawn (a
          // cancelled reminder). A patch can't remove it; a render does.
          const arrived = Object.values(delta.messages).flat().length;
          if (before === null || after !== before || arrived < msgs.length) refresh();
        }
      } catch {
        // Can't patch (offline blip, deploy in progress): the old way still works.
        refresh();
      } finally {
        inFlight = false;
      }
    };

    // The stream was down (server restart, network blip): whatever happened
    // meanwhile never arrived as events, so ask for it in one call.
    const recover = () => {
      // Changes made while offline reach the server before we ask what moved.
      void replayQueue()
        .then(() => catchUp())
        .then((r) => {
          const path = window.location.pathname;
          const onInbox = path.startsWith('/inbox') || path.startsWith('/focus');
          const open = openConversationId();
          // The rows and messages are patched; the open thread's header and
          // pages with their own server data still need a render.
          if (r.status !== 'ok' || !onInbox || (open && r.changed.includes(open))) refresh();
        });
    };

    const source = new EventSource('/api/events');
    let dropped = false;
    source.onerror = () => {
      dropped = true;
    };
    source.onopen = () => {
      if (dropped) recover();
      dropped = false;
    };
    source.onmessage = (ev) => {
      let data: RealtimeEvent;
      try {
        data = JSON.parse(ev.data);
      } catch {
        return;
      }
      handlers.current.forEach((h) => {
        try {
          h(data);
        } catch {
          /* ignore handler errors */
        }
      });
      if (data.type === 'connection.status') {
        refresh();
        return;
      }
      if (!PATCH_EVENTS.has(data.type)) return;
      if (data.conversationId) conversationIds.add(data.conversationId);
      if (data.messageId) messageIds.add(data.messageId);
      if (data.type === 'message.created' && data.messageId) createdIds.add(data.messageId);
      timer ??= setTimeout(flush, BATCH_MS);
    };

    // A tab that sat in the background (or a laptop that slept) may have
    // missed events while the stream was down: catch up once on return.
    // The page's own server data (Reports, Settings) still re-renders.
    let hiddenAt = 0;
    const onVisibility = () => {
      if (document.hidden) hiddenAt = Date.now();
      else if (hiddenAt && Date.now() - hiddenAt > 60_000) recover();
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      source.close();
      if (timer) clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the user can't change mid-session
  }, [router]);

  const subscribe = useCallback((h: Handler) => {
    handlers.current.add(h);
    return () => {
      handlers.current.delete(h);
    };
  }, []);

  return <Ctx.Provider value={{ subscribe, currentUser }}>{children}</Ctx.Provider>;
}

/** Subscribe to realtime events. The handler may change between renders. */
export function useRealtime(handler: Handler) {
  const ctx = useContext(Ctx);
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    if (!ctx) return;
    return ctx.subscribe((e) => ref.current(e));
  }, [ctx]);
}

export function useCurrentUser() {
  return useContext(Ctx)?.currentUser ?? null;
}
