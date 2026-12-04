'use client';

import { useEffect, useTransition } from 'react';
import { usePathname, useRouter, useSelectedLayoutSegment } from 'next/navigation';
import { ThreadView } from '@/components/inbox/thread-view';
import { InboxEmptyState } from '@/components/inbox/inbox-empty-state';
import { CachedThread } from '@/components/inbox/cached-thread';
import { FRESH_MS, pageFor } from '@/lib/thread-pages';
import { useLocalCacheVersion } from '@/lib/local-cache';
import { useLiveVersion } from '@/lib/live-store';
import { setRenderedThread } from '@/lib/soft-nav';

/**
 * The right-hand side of the inbox.
 *
 * Normally that is the server-rendered page for the URL (`children`). After
 * an in-browser move (see `lib/inbox-nav`) the URL is ahead of the page, and
 * this draws what the URL names from what the browser holds: the thread from
 * its stored screen data, or the empty state. A thread whose details are
 * older than `FRESH_MS` is re-rendered by the server behind it.
 */
export function InboxPane({
  children,
  hasConnection,
}: {
  children: React.ReactNode;
  hasConnection: boolean;
}) {
  const pathname = usePathname();
  const segment = useSelectedLayoutSegment();
  const router = useRouter();
  const [, start] = useTransition();
  useLocalCacheVersion();
  useLiveVersion();

  const rendered = segment && !segment.startsWith('__') ? decodeURIComponent(segment) : null;
  const wanted = pathname.startsWith('/inbox/')
    ? decodeURIComponent(pathname.split('/')[2] ?? '')
    : null;
  const ahead = wanted !== rendered;
  const entry = ahead && wanted ? pageFor(wanted) : undefined;
  const stale = ahead && wanted ? !entry || Date.now() - entry.at > FRESH_MS : false;

  useEffect(() => setRenderedThread(rendered), [rendered]);

  useEffect(() => {
    // Catch the page up with the URL: a refresh renders what the URL names.
    if (ahead && stale) start(() => router.refresh());
  }, [ahead, stale, wanted, router]);

  if (!ahead) return <>{children}</>;
  if (!wanted) return <InboxEmptyState hasConnection={hasConnection} />;
  if (!entry) return <CachedThread />;
  return <ThreadView key={wanted} data={entry.data} />;
}
