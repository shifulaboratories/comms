'use client';

import { useCallback, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Check, ChevronLeft, ChevronRight, PartyPopper, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ThreadShell } from '@/components/inbox/thread-shell';
import type { ThreadMessage } from '@/components/inbox/message-thread';
import type { MacroOption } from '@/components/inbox/macro-picker';
import type { SharedDraftItem } from '@/components/inbox/shared-drafts';
import type { BusinessHours } from '@/lib/availability';
import { updateConversation } from '@/server/actions/inbox';
import { undoToast } from '@/lib/undo';
import { cn } from '@/lib/utils';
import { useKeymap } from '@/components/app/keymap-provider';
import { prefetchConversation } from '@/lib/prefetch';

export interface FocusThread {
  conversationId: string;
  number: number;
  name: string;
  status: string;
  messages: ThreadMessage[];
  hasEarlier?: boolean;
  earlierCursor?: string | null;
  macros: MacroOption[];
  aiEnabled: boolean;
  aiDraft: string | null;
  initialDraft: { body: string; isPrivateNote: boolean; shared?: boolean } | null;
  canReact: boolean;
  isAdmin: boolean;
  sharedDrafts: SharedDraftItem[];
  businessHours: BusinessHours;
  signaturePreview: string | null;
  viaInbox: { name: string; color: string } | null;
}

function isTyping(): boolean {
  const el = document.activeElement;
  if (!el) return false;
  const tag = el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return (el as HTMLElement).isContentEditable;
}

/**
 * Full-screen, one-at-a-time chrome around the ordinary thread + composer.
 *
 * No list, no sidebar, no details pane — one conversation and a counter.
 * Sending or closing advances the stack; `j`/`k` skip back and forth; Esc
 * returns to the inbox. The overlay sits above the app shell so the rest of
 * the product literally cannot pull at your attention.
 */
export function FocusShell({
  queueKey,
  queueLabel,
  ids,
  thread,
  autoAdvance = true,
  exitHref = '/inbox',
}: {
  queueKey: string;
  queueLabel: string;
  ids: string[];
  thread: FocusThread | null;
  /** Their preference: move to the next thread after a reply or a close. */
  autoAdvance?: boolean;
  /**
   * Where Esc and the exit button go. Normally the inbox — but for someone
   * whose inbox IS this screen, plain `/inbox` would bounce them straight
   * back here, so that case passes the list's own URL instead.
   */
  exitHref?: string;
}) {
  const router = useRouter();
  const index = thread ? ids.indexOf(thread.conversationId) : -1;
  const total = ids.length;

  const go = useCallback(
    (id: string | undefined) => {
      if (id) router.push(`/focus?queue=${queueKey}&c=${id}`);
    },
    [router, queueKey],
  );

  const advance = useCallback(() => {
    if (index === -1) return;
    const next = ids[index + 1];
    if (next) go(next);
    else {
      toast.success('Stack finished — nice work');
      router.push(exitHref);
    }
  }, [ids, index, go, router, exitHref]);

  const back = useCallback(() => {
    if (index > 0) go(ids[index - 1]);
  }, [ids, index, go]);

  /**
   * What happens after you act on the thread you're looking at.
   *
   * Advancing is the point of a stack, but it also means never seeing the
   * message you just sent — so it's a preference. With it off, the screen
   * stays put and j moves you on when you're ready.
   */
  const afterAction = useCallback(() => {
    if (autoAdvance) advance();
    else router.refresh();
  }, [autoAdvance, advance, router]);

  const closeAndAdvance = useCallback(() => {
    if (!thread) return;
    const id = thread.conversationId;
    const prev = thread.status as 'open' | 'pending';
    void updateConversation({ id, status: 'closed' }).then((res) => {
      if (!res.ok) toast.error(res.error);
      else undoToast('Closed', () => updateConversation({ id, status: prev }));
    });
    afterAction();
  }, [thread, afterAction]);

  // The next thread in the stack is almost always where you go next.
  const nextId = index === -1 ? undefined : ids[index + 1];
  useEffect(() => {
    if (!nextId) return;
    const t = setTimeout(
      () => prefetchConversation(router, `/focus?queue=${queueKey}&c=${nextId}`),
      250,
    );
    return () => clearTimeout(t);
  }, [nextId, queueKey, router]);

  /**
   * Keys come from the user's keymap, through the one global listener: it
   * turns their next / previous / back / close / reply bindings into these
   * events while Focus is up. So a Superhuman or Gmail preset, or a custom
   * binding, works the same here as in the list.
   */
  useEffect(() => {
    const handlers: Record<string, () => void> = {
      'comms:focus-next': advance,
      'comms:focus-prev': back,
      'comms:focus-exit': () => router.push(exitHref),
      'comms:focus-close': closeAndAdvance,
    };
    for (const [name, fn] of Object.entries(handlers)) window.addEventListener(name, fn);
    return () => {
      for (const [name, fn] of Object.entries(handlers)) window.removeEventListener(name, fn);
    };
  }, [advance, back, closeAndAdvance, router, exitHref]);

  // Left and right arrows page through the stack too: the header's chevrons
  // promise it. Only when nothing in the keymap has claimed them.
  const { keymap } = useKeymap();
  const arrowsFree = !Object.values(keymap).some((b) =>
    b.some((x) => x === 'arrowleft' || x === 'arrowright'),
  );
  useEffect(() => {
    if (!arrowsFree) return;
    function onKey(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || isTyping()) return;
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        advance();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        back();
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [arrowsFree, advance, back]);

  return (
    <div className="bg-background fixed inset-0 z-50 flex flex-col">
      {/* Minimal top strip: exit, queue name, progress, prev/next. */}
      <header className="bg-surface/80 flex h-12 shrink-0 items-center gap-2 border-b px-3 backdrop-blur-xl">
        <Link
          href={exitHref}
          className="text-muted-foreground hover:bg-accent hover:text-foreground rounded-lg p-1.5 transition-colors"
          aria-label="Exit focus mode"
          title="Exit (Esc)"
        >
          <X className="h-4 w-4" />
        </Link>
        <span className="type-caption text-muted-foreground font-medium">{queueLabel}</span>

        {thread && (
          <>
            <span className="text-muted-foreground/40">·</span>
            <span className="min-w-0 truncate text-[13px] font-semibold tracking-[-0.01em]">
              {thread.name}
            </span>
            <span className="tabular bg-secondary text-muted-foreground hidden shrink-0 rounded-md px-1.5 py-px font-mono text-[11px] sm:inline">
              #{thread.number}
            </span>
          </>
        )}

        <div className="ml-auto flex items-center gap-1">
          {total > 0 && index >= 0 && (
            <span className="tabular text-muted-foreground mr-1 text-[12px] font-medium">
              {index + 1} <span className="text-muted-foreground/50">of</span> {total}
            </span>
          )}
          <Button
            size="icon-sm"
            variant="ghost"
            onClick={back}
            disabled={index <= 0}
            aria-label="Previous (k)"
            title="Previous (k)"
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            onClick={advance}
            disabled={index === -1}
            aria-label="Skip (j)"
            title="Skip (j)"
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
          {thread && thread.status !== 'closed' && (
            <Button size="sm" onClick={closeAndAdvance} className="ml-1">
              <Check className="h-3.5 w-3.5" />
              Close
              <kbd className="border-primary-foreground/25 ml-0.5 hidden rounded border px-1 text-[10px] opacity-70 md:inline">
                e
              </kbd>
            </Button>
          )}
        </div>
      </header>

      {thread ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <ThreadShell
            conversationId={thread.conversationId}
            messages={thread.messages}
            hasEarlier={thread.hasEarlier}
            earlierCursor={thread.earlierCursor}
            macros={thread.macros}
            aiEnabled={thread.aiEnabled}
            aiDraft={thread.aiDraft}
            initialDraft={thread.initialDraft}
            canReact={thread.canReact}
            sharedDrafts={thread.sharedDrafts}
            isAdmin={thread.isAdmin}
            businessHours={thread.businessHours}
            signaturePreview={thread.signaturePreview}
            viaInbox={thread.viaInbox}
            onSent={afterAction}
          />
        </div>
      ) : (
        <div className="flex flex-1 items-center justify-center p-8">
          <div className={cn('animate-slide-up max-w-[340px] text-center')}>
            <div className="bg-primary text-primary-foreground mx-auto mb-4 grid h-14 w-14 place-items-center rounded-2xl">
              <PartyPopper className="h-6 w-6" />
            </div>
            <h2 className="text-[15px] font-semibold tracking-[-0.01em]">The stack is clear</h2>
            <p className="text-muted-foreground mt-1.5 text-[13px] leading-relaxed">
              Nothing left in {queueLabel.toLowerCase()}. That's the whole point of this screen.
            </p>
            <Button asChild className="mt-5">
              <Link href={exitHref}>Back to the inbox</Link>
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
