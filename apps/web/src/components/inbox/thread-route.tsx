'use client';

import { useEffect } from 'react';
import { ThreadView, type ThreadPageData } from '@/components/inbox/thread-view';
import { rememberPage } from '@/lib/thread-pages';

/** A server-rendered thread: drawn as is, and kept for opening it again later. */
export function ThreadRoute({ data }: { data: ThreadPageData }) {
  useEffect(() => rememberPage(data), [data]);
  return <ThreadView data={data} />;
}
