'use client';

import type { ComponentProps } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { ConversationListPane } from '@/components/inbox/conversation-list';
import { cachedRows, localCacheReady, useLocalCacheVersion } from '@/lib/local-cache';
import type { ConversationListItem } from '@/server/queries';

type PaneProps = Omit<ComponentProps<typeof ConversationListPane>, 'conversations'>;

/**
 * The conversation list while the server gathers the working set: this
 * browser's local copy when it has one, a skeleton otherwise.
 */
export function CachedListPane(props: PaneProps) {
  useLocalCacheVersion();
  const rows = localCacheReady() ? cachedRows<ConversationListItem>() : [];
  if (rows.length === 0) return <ListSkeleton />;
  return <ConversationListPane {...props} conversations={rows} fromLocalCopy />;
}

function ListSkeleton() {
  return (
    <div
      className="bg-surface hidden w-full shrink-0 flex-col border-r md:flex md:w-[380px]"
      aria-busy="true"
      aria-label="Loading conversations"
    >
      <div className="pane-x pb-3 pt-3">
        <Skeleton className="h-9 w-full rounded-lg" />
      </div>
      <div className="flex-1 space-y-1 overflow-hidden p-2">
        {Array.from({ length: 9 }, (_, i) => (
          <div key={i} className="flex items-center gap-3 rounded-lg px-2 py-2.5">
            <Skeleton className="h-9 w-9 shrink-0 rounded-full" />
            <div className="min-w-0 flex-1 space-y-1.5">
              <Skeleton className="h-3 w-1/2" />
              <Skeleton className="h-2.5 w-4/5" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
