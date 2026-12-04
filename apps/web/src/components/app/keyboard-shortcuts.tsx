'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useInboxRouter } from '@/lib/soft-nav';
import { toast } from 'sonner';
import { Keyboard } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { updateConversation } from '@/lib/offline-queue';
import { siblingConversationId } from '@/lib/inbox-nav';
import { prefetchConversation } from '@/lib/prefetch';
import { undoLast, undoToast } from '@/lib/undo';
import { triage } from '@/lib/triage';
import { folderHref } from '@/lib/folder-nav';
import { patchRow } from '@/lib/live-store';
import { useCurrentUser } from '@/components/app/realtime-provider';
import { markUnread } from '@/server/actions/inbox';
import { useKeymap } from '@/components/app/keymap-provider';
import { useGlobalShortcuts } from '@/lib/use-global-shortcuts';
import {
  FOLDER_SLOTS,
  KEY_ACTIONS,
  formatBinding,
  isMacPlatform,
  type KeyActionGroup,
  type FolderActionId,
} from '@/lib/keymap';

/**
 * The one global shortcut listener.
 *
 * Every binding comes from the user's keymap, so the cheat sheet below and the
 * settings editor can never drift from what the keys actually do. Components
 * that own their own UI (the palette, the compose dialog, the snooze menu) are
 * opened by event rather than by listening for keys themselves — a second
 * listener would double-fire and break sequences.
 */
export function KeyboardShortcuts() {
  const router = useInboxRouter();
  const pathname = usePathname();
  const [helpOpen, setHelpOpen] = useState(false);
  const { keymap } = useKeymap();

  const activeId = pathname.startsWith('/inbox/')
    ? (pathname.split('/inbox/')[1]?.split('/')[0] ?? null)
    : null;

  // Focus mode has its own stack: next/prev/close mean something different
  // there, so those bindings are forwarded to it instead of handled here.
  const inFocusMode = pathname.startsWith('/focus');

  const me = useCurrentUser();
  const send = (name: string, detail?: unknown) =>
    window.dispatchEvent(
      detail === undefined ? new Event(name) : new CustomEvent(name, { detail }),
    );

  /** Handlers that work in Focus too: they act on the composer or the toast. */
  const composeHandlers = {
    'conversation.note': () => send('comms:compose-note'),
    'conversation.macro': () => send('comms:compose-macro'),
    'app.undo': () => undoLast(),
  };

  const folderHandlers = Object.fromEntries(
    FOLDER_SLOTS.map((n) => [
      `go.folder${n}` as FolderActionId,
      () => {
        const href = folderHref(n);
        if (href) router.push(href);
      },
    ]),
  ) as Record<FolderActionId, () => void>;

  const go = (direction: 1 | -1) => {
    const next = siblingConversationId(activeId, direction);
    if (next && next !== activeId) router.push(`/inbox/${next}`);
  };

  // Warm the neighbours, so the next j or k (or close-and-advance) lands on a
  // thread that is already rendered. Waits a beat so holding j down doesn't
  // fan out a render for every row it flies past.
  useEffect(() => {
    if (!activeId || inFocusMode) return;
    const t = setTimeout(() => {
      for (const id of [siblingConversationId(activeId, 1), siblingConversationId(activeId, -1)]) {
        if (id && id !== activeId) prefetchConversation(router, `/inbox/${id}`);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [activeId, inFocusMode, router]);

  /** Only fire conversation actions when one is actually open. */
  const onOpen = (fn: () => void) => () => {
    if (activeId) fn();
  };

  useGlobalShortcuts(
    inFocusMode
      ? // Focus mode drives its own stack, so navigation and triage are handed
        // to it as events rather than routed to /inbox URLs. Same keys, same
        // keymap, different meaning of "next".
        {
          'nav.next': () => window.dispatchEvent(new Event('comms:focus-next')),
          'nav.prev': () => window.dispatchEvent(new Event('comms:focus-prev')),
          'nav.back': () => window.dispatchEvent(new Event('comms:focus-exit')),
          'conversation.close': () => window.dispatchEvent(new Event('comms:focus-close')),
          'conversation.reply': () => window.dispatchEvent(new Event('comms:focus-composer')),
          'compose.new': () => window.dispatchEvent(new Event('comms:new-conversation')),
          'app.search': () => window.dispatchEvent(new Event('comms:open-palette')),
          'app.help': () => setHelpOpen((o) => !o),
          ...composeHandlers,
        }
      : {
          ...composeHandlers,
          ...folderHandlers,
          'conversation.assignMe': onOpen(() => {
            if (me) triage(activeId!, { assigneeId: me.id }, 'Assigned to you');
          }),
          'conversation.assign': onOpen(() => send('comms:open-palette', { query: 'assign ' })),
          'conversation.priority': onOpen(() => send('comms:open-palette', { query: 'priority ' })),
          'conversation.mute': onOpen(() => send('comms:toggle-mute')),
          'conversation.unread': onOpen(() => {
            const id = activeId!;
            // Leave first: the open thread marks itself read.
            router.push('/inbox');
            patchRow<{ id: string; unreadCount?: number }>(id, (r) => ({
              ...r,
              unreadCount: Math.max(r.unreadCount ?? 0, 1),
            }));
            void markUnread(id).then((res) => {
              if (!res.ok) toast.error(res.error);
            });
          }),
          'conversation.select': onOpen(() => send('comms:toggle-select', activeId)),
          'view.details': () => send('comms:toggle-details'),
          'nav.next': () => go(1),
          'nav.prev': () => go(-1),
          'nav.back': () => {
            if (activeId) router.push('/inbox');
          },

          'conversation.close': onOpen(() => {
            // Close, then advance to the next conversation — the game loop.
            const id = activeId!;
            const next = siblingConversationId(activeId, 1) ?? siblingConversationId(activeId, -1);
            const reopen = () =>
              patchRow<{ id: string; status?: string }>(id, (r) => ({ ...r, status: 'open' }));
            patchRow<{ id: string; status?: string }>(id, (r) => ({ ...r, status: 'closed' }));
            void updateConversation({ id, status: 'closed' }).then((res) => {
              if (!res.ok) {
                reopen();
                toast.error(res.error);
              } else
                undoToast('Closed', () => updateConversation({ id, status: 'open' }), {
                  // The row comes back at once, offline included.
                  onUndone: () => {
                    reopen();
                    router.refresh();
                  },
                });
            });
            router.push(next ? `/inbox/${next}` : '/inbox');
          }),
          'conversation.snooze': onOpen(() => window.dispatchEvent(new Event('comms:snooze-open'))),
          'conversation.tag': onOpen(() => window.dispatchEvent(new Event('comms:tag-open'))),
          'conversation.reply': onOpen(() =>
            window.dispatchEvent(new Event('comms:focus-composer')),
          ),

          'go.inbox': () => router.push('/inbox'),
          'go.mine': () => router.push('/inbox?assignee=me'),
          'go.unassigned': () => router.push('/inbox?assignee=unassigned'),
          'go.closed': () => router.push('/inbox?status=closed'),

          'compose.new': () => window.dispatchEvent(new Event('comms:new-conversation')),
          'app.search': () => window.dispatchEvent(new Event('comms:open-palette')),
          // Registered only with a thread open. A no-op handler would still swallow
          // the keypress, taking the browser's own find away on every other screen.
          ...(activeId
            ? { 'app.find': () => window.dispatchEvent(new Event('comms:thread-find')) }
            : {}),
          'app.help': () => setHelpOpen((o) => !o),
        },
  );

  const isMac = isMacPlatform();
  // Nine folder rows would bury everything else in the cheat sheet: show the
  // first as the pattern for all of them.
  const groups = KEY_ACTIONS.filter(
    (a) => !a.id.startsWith('go.folder') || a.id === 'go.folder1',
  ).reduce<Record<string, typeof KEY_ACTIONS>>((acc, action) => {
    const shown =
      action.id === 'go.folder1' ? { ...action, label: 'Folder 1 to 9 (by number)' } : action;
    acc[action.group] = [...(acc[action.group] ?? []), shown];
    return acc;
  }, {});

  return (
    <Dialog open={helpOpen} onOpenChange={setHelpOpen}>
      <DialogContent className="max-h-[80dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <span className="bg-brand-muted text-brand grid h-7 w-7 place-items-center rounded-lg">
              <Keyboard className="h-3.5 w-3.5" />
            </span>
            Keyboard shortcuts
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4 pt-1">
          {(Object.keys(groups) as KeyActionGroup[]).map((group) => (
            <div key={group}>
              <p className="type-micro text-muted-foreground/70 px-2 pb-1">{group}</p>
              {groups[group]!.map((action) => {
                const bindings = keymap[action.id] ?? [];
                return (
                  <div
                    key={action.id}
                    className="hover:bg-accent/60 flex items-center justify-between gap-4 rounded-lg px-2 py-1.5 text-[13px]"
                  >
                    <span className="min-w-0 truncate">{action.label}</span>
                    <span className="flex shrink-0 items-center gap-1.5">
                      {bindings.length === 0 ? (
                        <span className="text-muted-foreground/60 text-[11px]">Not set</span>
                      ) : (
                        <BindingKeys binding={bindings[0]!} isMac={isMac} />
                      )}
                    </span>
                  </div>
                );
              })}
            </div>
          ))}

          {/* Context-specific keys the global map doesn't own. */}
          <div>
            <p className="type-micro text-muted-foreground/70 px-2 pb-1">In the composer</p>
            {[
              { label: 'Macros', keys: [['/']] },
              { label: 'Accept AI draft', keys: [['⇥']] },
              { label: 'Send', keys: [['↵']] },
              { label: 'New line', keys: [['⇧', '↵']] },
            ].map((row) => (
              <div
                key={row.label}
                className="hover:bg-accent/60 flex items-center justify-between rounded-lg px-2 py-1.5 text-[13px]"
              >
                <span>{row.label}</span>
                <span className="flex items-center gap-1">
                  {row.keys[0]!.map((k) => (
                    <Kbd key={k}>{k}</Kbd>
                  ))}
                </span>
              </div>
            ))}
          </div>
        </div>

        <Link
          href="/settings/keyboard"
          onClick={() => setHelpOpen(false)}
          className="text-muted-foreground hover:bg-accent hover:text-foreground mt-1 block rounded-lg border px-3 py-2 text-center text-[12px] transition-colors"
        >
          Customize shortcuts →
        </Link>
      </DialogContent>
    </Dialog>
  );
}

function Kbd({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="bg-secondary text-muted-foreground grid h-6 min-w-6 place-items-center rounded-md border px-1.5 font-sans text-[11px]">
      {children}
    </kbd>
  );
}

/** One binding, with `then` between the chords of a sequence. */
export function BindingKeys({ binding, isMac }: { binding: string; isMac?: boolean }) {
  const chords = formatBinding(binding, isMac);
  return (
    <>
      {chords.map((chord, i) => (
        <span key={i} className="flex items-center gap-1">
          {i > 0 && <span className="text-muted-foreground/60 px-0.5 text-[10px]">then</span>}
          {chord.map((part, j) => (
            <Kbd key={j}>{part}</Kbd>
          ))}
        </span>
      ))}
    </>
  );
}
