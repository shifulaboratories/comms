import { Skeleton } from '@/components/ui/skeleton';

/**
 * Shown the instant a conversation is opened, while the server gathers the
 * thread. The list stays put (it lives in the layout above), so moving with
 * j/k swaps only this pane, and the shape matches the real thread closely
 * enough that the switch doesn't flash.
 */
export default function ConversationLoading() {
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
