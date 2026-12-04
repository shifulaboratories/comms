import Link from 'next/link';
import { MessagesSquare, Plug } from 'lucide-react';
import { Button } from '@/components/ui/button';

/** The inbox with nothing open. Shared by the page and the in-browser pane. */
export function InboxEmptyState({ hasConnection }: { hasConnection: boolean }) {
  return (
    <div className="relative flex h-full flex-1 items-center justify-center overflow-hidden p-8">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 opacity-50 dark:opacity-25"
        style={{
          backgroundImage: 'radial-gradient(hsl(var(--border-strong)) 1px, transparent 1px)',
          backgroundSize: '22px 22px',
          maskImage: 'radial-gradient(ellipse 60% 50% at 50% 50%, black, transparent)',
          WebkitMaskImage: 'radial-gradient(ellipse 60% 50% at 50% 50%, black, transparent)',
        }}
      />

      <div className="animate-slide-up relative max-w-[340px] text-center">
        {hasConnection ? (
          <>
            <div className="bg-surface mx-auto mb-4 grid h-12 w-12 place-items-center rounded-xl border shadow-sm">
              <MessagesSquare className="text-muted-foreground h-5 w-5" />
            </div>
            <h2 className="text-[15px] font-semibold tracking-[-0.01em]">Select a conversation</h2>
            <p className="text-muted-foreground mt-1.5 text-[13px] leading-relaxed">
              Choose one from the list to start replying, or press{' '}
              <kbd className="bg-secondary rounded border px-1 py-px font-sans text-[11px]">⌘K</kbd>{' '}
              to search.
            </p>
          </>
        ) : (
          <>
            <div className="bg-primary text-primary-foreground mx-auto mb-4 grid h-12 w-12 place-items-center rounded-xl">
              <Plug className="h-5 w-5" />
            </div>
            <h2 className="text-[15px] font-semibold tracking-[-0.01em]">Connect your iMessage</h2>
            <p className="text-muted-foreground mt-1.5 text-[13px] leading-relaxed">
              Comms works through a Mac you leave running. We&apos;ll walk you through it step by
              step — about fifteen minutes, no technical experience needed.
            </p>
            <Button asChild className="mt-5">
              <Link href="/settings/inboxes/setup">Start guided setup</Link>
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
