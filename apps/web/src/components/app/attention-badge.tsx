'use client';

import { useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { useLiveCounts } from '@/lib/live-store';
import { setDockBadge, titleWithCount } from '@/lib/desktop-notify';

/**
 * Puts the number of threads waiting on you where you can see it with Comms
 * in the background: the tab title, `(3) Inbox · Comms`, and the dock or
 * taskbar badge when Comms is installed as an app.
 *
 * Also registers the service worker that makes Comms installable and lets a
 * click on a desktop notification bring the app forward on the right thread.
 */
export function AttentionBadge({ counts }: { counts: Record<string, number> }) {
  const live = useLiveCounts(counts);
  const count = live.attention ?? 0;
  const router = useRouter();
  const countRef = useRef(count);
  countRef.current = count;
  const applyRef = useRef<(() => void) | null>(null);

  useEffect(() => setDockBadge(count), [count]);

  // The count goes in a <title> of our own, put first in <head> so it's the
  // one the browser shows. Rewriting the page's own title instead would race
  // React: Next streams it in and hydrates it late, and any edit before then
  // is a hydration mismatch. Ours mirrors the page's title, so per-page
  // titles still come through.
  useEffect(() => {
    const mine = document.createElement('title');
    mine.dataset.comms = 'count';
    document.head.prepend(mine);
    const apply = () => {
      const page = Array.from(document.querySelectorAll('title')).filter((t) => t !== mine);
      const base = page.at(-1)?.textContent || 'Comms';
      const next = titleWithCount(base, countRef.current);
      if (mine.textContent !== next) mine.textContent = next;
      // React adds the next page's title at the top of <head> on a client
      // navigation; stay in front of it.
      if (document.querySelector('title') !== mine) document.head.prepend(mine);
    };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(document.documentElement, {
      subtree: true,
      childList: true,
      characterData: true,
    });
    applyRef.current = apply;
    return () => {
      observer.disconnect();
      applyRef.current = null;
      mine.remove();
    };
  }, []);

  useEffect(() => applyRef.current?.(), [count]);

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
    // The worker asks an existing window to open the thread rather than
    // opening a second copy of the app.
    const onMessage = (e: MessageEvent) => {
      const data = e.data as { type?: string; url?: string } | null;
      if (data?.type === 'navigate' && data.url?.startsWith('/')) router.push(data.url);
    };
    navigator.serviceWorker.addEventListener('message', onMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onMessage);
  }, [router]);

  return null;
}
