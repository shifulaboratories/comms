'use client';

import { useParams } from 'next/navigation';
import { Skeleton } from '@/components/ui/skeleton';
import { MessageThread, type ThreadMessage } from '@/components/inbox/message-thread';
import { cachedThread, useLocalCacheVersion } from '@/lib/local-cache';
import { knownRow } from '@/lib/live-store';

/**
 * What shows the instant a thread is opened, while the server gathers it:
 * the thread itself, from this browser's local copy, when there is one;
 * otherwise a skeleton in its shape. Nothing here acts on the thread (no read
 * receipt, no composer): the real page replaces it within moments.
 */
export function CachedThread() {
  useLocalCacheVersion();
  const params = useParams<{ conversationId?: string }>();
  const id = params?.conversationId;
  const cached = id ? cachedThread<ThreadMessage>(id) : undefined;
  if (!id || !cached || cached.messages.length === 0) return <ThreadSkeleton />;

  const row = knownRow<{ id: string; status?: string; number?: number }>(id);
  return (
    <div className="flex h-full min-h-0 flex-1" aria-busy="true">
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="border-border-strong bg-background/80 flex h-[52px] shrink-0 items-center gap-2 border-b border-dashed px-2.5 md:gap-2.5 md:px-4">
          <h1 className="truncate text-[14px] font-semibold tracking-[-0.01em]">
            {cached.title ?? 'Conversation'}
          </h1>
          {row?.number != null && (
            <span className="tabular text-muted-foreground hidden shrink-0 rounded-md border px-1.5 py-px font-mono text-[10.5px] xl:inline">
              #{row.number}
            </span>
          )}
          {row?.status && (
            <span className="text-muted-foreground text-[11.5px] capitalize">{row.status}</span>
          )}
        </header>
        <MessageThread
          conversationId={id}
          messages={cached.messages}
          hasEarlier={cached.hasEarlier}
          earlierCursor={cached.earlierCursor}
          preview
        />
        <div className="shrink-0 border-t p-3">
          <Skeleton className="h-11 w-full rounded-xl" />
        </div>
      </div>
    </div>
  );
}

function ThreadSkeleton() {
  const bubbles: { side: 'in' | 'out'; width: string }[] = [
    { side: 'in', width: 'w-[46%]' },
    { side: 'in', width: 'w-[30%]' },
    { side: 'out', width: 'w-[52%]' },
    { side: 'in', width: 'w-[38%]' },
    { side: 'out', width: 'w-[26%]' },
    { side: 'out', width: 'w-[44%]' },
  ];

  return (
    <div className="flex h-full min-h-0 flex-1" aria-busy="true" aria-label="Loading conversation">
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-14 shrink-0 items-center gap-3 border-b px-4">
          <Skeleton className="h-8 w-8 rounded-full" />
          <div className="space-y-1.5">
            <Skeleton className="h-3.5 w-36" />
            <Skeleton className="h-2.5 w-20" />
          </div>
        </div>

        <div className="flex min-h-0 flex-1 flex-col justify-end gap-2.5 overflow-hidden px-6 py-5">
          {bubbles.map((b, i) => (
            <div key={i} className={b.side === 'out' ? 'flex justify-end' : 'flex'}>
              <Skeleton className={`h-9 rounded-2xl ${b.width}`} />
            </div>
          ))}
        </div>

        <div className="shrink-0 border-t p-3">
          <Skeleton className="h-11 w-full rounded-xl" />
        </div>
      </div>
    </div>
  );
}
