'use client';

import { useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { hasPage } from '@/lib/thread-pages';

/**
 * Moving around the inbox without a page render.
 *
 * Inside the inbox, switching folders (`/inbox?status=snoozed`) or opening a
 * thread whose screen data this browser already has (`/inbox/conv_…`) only
 * changes the URL (`history.pushState`, which Next's router follows): the
 * list filters what it holds and `InboxPane` draws the thread from the local
 * copy. Everything else is an ordinary navigation.
 */

const isOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;

let fullscreenLayout = false;
let enabled = true;
/** The thread the server-rendered page shows (see `InboxPane`). */
let renderedThread: string | null = null;

export function setRenderedThread(id: string | null) {
  renderedThread = id;
}

export function configureInboxNav(opts: { fullscreen: boolean; enabled?: boolean }) {
  fullscreenLayout = opts.fullscreen;
  enabled = opts.enabled ?? true;
}

/** Whether `href` can be shown from what this browser already holds. */
export function canSoftNavigate(href: string): boolean {
  if (!enabled || typeof window === 'undefined') return false;
  let url: URL;
  try {
    url = new URL(href, window.location.href);
  } catch {
    return false;
  }
  if (url.origin !== window.location.origin) return false;
  // Only within the inbox: its layout (the list, the pane) is what draws it.
  if (!window.location.pathname.startsWith('/inbox')) return false;
  if (url.pathname === '/inbox') {
    // Fullscreen people go to Focus from the empty inbox; the server does that.
    return !(fullscreenLayout && url.searchParams.get('list') !== '1');
  }
  const m = /^\/inbox\/([^/]+)$/.exec(url.pathname);
  if (!m) return false;
  const id = decodeURIComponent(m[1]!);
  // Back to the page the server rendered: an ordinary navigation, so it is
  // re-rendered if it has gone stale rather than shown as it was.
  // Offline, though, the page as it was beats an error page.
  if (id === renderedThread) return isOffline();
  return hasPage(id);
}

export function softNavigate(href: string): void {
  const url = new URL(href, window.location.href);
  const next = url.pathname + url.search + url.hash;
  if (next === window.location.pathname + window.location.search + window.location.hash) return;
  window.history.pushState(null, '', next);
}

/** `router.push`, but without a page render when the browser can draw it. */
export function inboxNavigate(router: { push: (href: string) => void }, href: string): void {
  if (canSoftNavigate(href)) softNavigate(href);
  else if (!isOffline()) router.push(href);
  else {
    // Offline, moving on to a thread this browser doesn't hold (j/k, close
    // and advance): land on the list rather than stay on the one just closed.
    const list = '/inbox' + window.location.search;
    if (
      /^\/inbox\/[^/]+$/.test(new URL(href, window.location.href).pathname) &&
      canSoftNavigate(list)
    )
      softNavigate(list);
    else blockedOffline();
  }
}

/**
 * Offline, a navigation the browser can't draw would fall through to the
 * browser's own error page and lose the inbox. Say so and stay put instead.
 */
export function blockedOffline(): boolean {
  if (!isOffline()) return false;
  toast("You're offline", {
    id: 'offline-nav',
    description: "This isn't saved on this device yet. It opens once you're back online.",
  });
  return true;
}

/**
 * `useRouter()`, with `push` going through `inboxNavigate`. A drop-in for the
 * inbox's own controls (j/k, close-and-advance, the palette, folder jumps).
 */
export function useInboxRouter() {
  const router = useRouter();
  return useMemo(
    () => ({
      ...router,
      push: (href: string) => inboxNavigate(router, href),
      // Called through, not copied: `OfflineStatus` wraps the router's own
      // refresh, and a copy taken before that would skip its offline guard.
      refresh: () => router.refresh(),
    }),
    [router],
  );
}
