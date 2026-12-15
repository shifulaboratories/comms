'use client';

import { useEffect, useMemo, useRef, useState, useTransition } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useInboxRouter } from '@/lib/soft-nav';
import { toast } from 'sonner';
import {
  Search,
  Inbox,
  Settings,
  Users,
  Hash,
  Zap,
  MessageSquare,
  ListFilter,
  UserPlus,
  Flag,
  Clock,
  Tag,
  BellOff,
  Mail,
  Check,
  FileText,
  Keyboard,
  Focus,
  CheckCheck,
  PanelRight,
  SquarePen,
  Send,
  History,
} from 'lucide-react';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { searchConversations, type SearchHit } from '@/server/actions/search';
import { parseSearchQuery, searchFiltersToHref } from '@/lib/search-query';
import { cn } from '@/lib/utils';
import { matchesLabel } from '@/lib/palette-match';
import { triage } from '@/lib/triage';
import { knownRow, patchRow } from '@/lib/live-store';
import { siblingConversationId } from '@/lib/inbox-nav';
import { SNOOZE_PRESETS } from '@/lib/snooze';
import { useCurrentUser } from '@/components/app/realtime-provider';
import { markUnread } from '@/server/actions/inbox';
import { toggleTag } from '@/lib/offline-queue';
import { undoToast } from '@/lib/undo';
import { readRecents, rememberRecent, withRecentsFirst } from '@/lib/palette-recents';
import { useKeymap } from '@/components/app/keymap-provider';
import { BindingKeys } from '@/components/app/keyboard-shortcuts';
import { isMacPlatform, type KeyActionId } from '@/lib/keymap';

type Item = {
  id: string;
  label: string;
  sub?: string;
  icon: React.ElementType;
  action: () => void;
  /** The shortcut that does the same thing, shown so the palette teaches it. */
  keyAction?: KeyActionId;
  recent?: boolean;
};

export function CommandPalette({
  tags = [],
  agents = [],
  macros = [],
  isAdmin = false,
}: {
  /** Used to resolve `tag:name` operators to ids, and to tag the open thread. */
  tags?: { id: string; name: string }[];
  /** Assignable teammates, for "Assign to …" on the open thread. */
  agents?: { id: string; name: string | null; email: string }[];
  /** Macros, for "Macro: …" into the open thread's composer. */
  macros?: { id: string; name: string; shortcut?: string | null; summary?: string[] }[];
  /** Agents never see workspace-level destinations they cannot open. */
  isAdmin?: boolean;
}) {
  const router = useInboxRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const me = useCurrentUser();
  // The conversation on screen, in the inbox or in Focus. Thread actions only
  // appear when there is one.
  const activeId = pathname.startsWith('/inbox/')
    ? (pathname.split('/')[2] ?? null)
    : pathname.startsWith('/focus')
      ? searchParams.get('c')
      : null;
  const presetQuery = useRef<string | null>(null);
  const tagNameToId = useMemo(() => new Map(tags.map((t) => [t.name.toLowerCase(), t.id])), [tags]);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [active, setActive] = useState(0);
  const [, startSearch] = useTransition();
  const { keymap } = useKeymap();
  const isMac = isMacPlatform();
  const [recent, setRecent] = useState<string[]>([]);

  // The keyboard binding lives in the user's keymap, not here — a second
  // keydown listener would double-fire and break sequence shortcuts. This
  // component just responds to being asked to open (by key, or by the sidebar
  // button).
  useEffect(() => {
    const onOpen = () => setOpen(true);
    // Shortcuts like `a` (assign) open the palette already narrowed down.
    const onToggle = (e: Event) => {
      const query = (e as CustomEvent<{ query?: string } | undefined>).detail?.query;
      if (query) {
        presetQuery.current = query;
        setOpen(true);
      } else setOpen((o) => !o);
    };
    window.addEventListener('comms:open-command', onOpen);
    window.addEventListener('comms:open-palette', onToggle);
    return () => {
      window.removeEventListener('comms:open-command', onOpen);
      window.removeEventListener('comms:open-palette', onToggle);
    };
  }, []);

  useEffect(() => {
    if (open) {
      setRecent(readRecents());
      setQuery(presetQuery.current ?? '');
      presetQuery.current = null;
      setHits([]);
      setActive(0);
    }
  }, [open]);

  /**
   * Search operators: `tag:billing`, `status:open`, `from:jordan`, `is:unread`.
   * Recognised operators become inbox filters; the leftover words are the
   * free-text query.
   */
  const parsed = useMemo(() => parseSearchQuery(query), [query]);

  useEffect(() => {
    const q = parsed.text.trim();
    if (q.length < 2) {
      setHits([]);
      return;
    }
    const t = setTimeout(() => {
      startSearch(async () => setHits(await searchConversations(q)));
    }, 200);
    return () => clearTimeout(t);
  }, [parsed.text]);

  const nav = (href: string) => {
    setOpen(false);
    router.push(href);
  };

  const send = (name: string) => () => {
    setOpen(false);
    window.dispatchEvent(new Event(name));
  };

  const commands: Item[] = useMemo(
    () => [
      {
        id: 'inbox',
        label: 'Go to Inbox',
        icon: Inbox,
        keyAction: 'go.inbox',
        action: () => nav('/inbox'),
      },
      {
        id: 'mine',
        label: 'Assigned to me',
        icon: Users,
        keyAction: 'go.mine',
        action: () => nav('/inbox?assignee=me'),
      },
      {
        id: 'unassigned',
        label: 'Unassigned',
        icon: Hash,
        keyAction: 'go.unassigned',
        action: () => nav('/inbox?assignee=unassigned'),
      },
      {
        id: 'snoozed',
        label: 'Snoozed',
        icon: Clock,
        keyAction: 'go.snoozed',
        action: () => nav('/inbox?status=snoozed'),
      },
      {
        id: 'closed',
        label: 'Closed',
        icon: CheckCheck,
        keyAction: 'go.closed',
        action: () => nav('/inbox?status=closed'),
      },
      {
        id: 'focus',
        label: 'Focus mode',
        icon: Focus,
        keyAction: 'go.focus',
        action: () => nav('/focus'),
      },
      {
        id: 'new',
        label: 'New conversation',
        icon: SquarePen,
        keyAction: 'compose.new',
        action: send('comms:new-conversation'),
      },
      {
        id: 'details',
        label: 'Show / hide details',
        icon: PanelRight,
        keyAction: 'view.details',
        action: send('comms:toggle-details'),
      },
      {
        id: 'shortcuts',
        label: 'Keyboard shortcuts',
        icon: Keyboard,
        keyAction: 'app.help',
        action: send('comms:open-shortcuts'),
      },
      {
        id: 'keyboard-settings',
        label: 'Customize keyboard shortcuts',
        icon: Keyboard,
        action: () => nav('/settings/keyboard'),
      },
      { id: 'settings', label: 'Settings', icon: Settings, action: () => nav('/settings') },
      ...(isAdmin
        ? [
            {
              id: 'automations',
              label: 'Automations',
              icon: Zap,
              action: () => nav('/settings/automations'),
            },
            {
              id: 'macros-settings',
              label: 'Edit macros',
              icon: FileText,
              action: () => nav('/settings/macros'),
            },
          ]
        : []),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isAdmin],
  );

  /**
   * Actions on the open conversation. With nothing typed, only the few most
   * used show; typing narrows the full set ("as ja" → Assign to Jamie).
   */
  const threadCommands: (Item & { featured?: boolean })[] = useMemo(() => {
    if (!activeId) return [];
    const id = activeId;
    const row = knownRow<{ id: string; mutedAt?: unknown; tags?: { tag: { id: string } }[] }>(id);
    const tagged = new Set(row?.tags?.map((t) => t.tag.id) ?? []);
    const done = () => setOpen(false);
    const advance = () => {
      const next = siblingConversationId(id, 1) ?? siblingConversationId(id, -1);
      if (pathname.startsWith('/inbox/')) router.push(next ? `/inbox/${next}` : '/inbox');
    };
    const out: (Item & { featured?: boolean })[] = [];
    if (me) {
      out.push({
        id: 'assign-me',
        label: 'Assign to me',
        icon: UserPlus,
        featured: true,
        keyAction: 'conversation.assignMe',
        action: () => {
          done();
          triage(id, { assigneeId: me.id }, 'Assigned to you');
        },
      });
    }
    for (const a of agents) {
      if (a.id === me?.id) continue;
      const name = a.name ?? a.email;
      out.push({
        id: `assign-${a.id}`,
        label: `Assign to ${name}`,
        icon: UserPlus,
        action: () => {
          done();
          triage(id, { assigneeId: a.id }, `Assigned to ${name}`);
        },
      });
    }
    out.push({
      id: 'unassign',
      label: 'Assign to nobody (unassign)',
      icon: UserPlus,
      action: () => {
        done();
        triage(id, { assigneeId: null }, 'Unassigned');
      },
    });
    for (const p of ['urgent', 'high', 'normal', 'low'] as const) {
      out.push({
        id: `priority-${p}`,
        label: `Priority: ${p[0]!.toUpperCase()}${p.slice(1)}`,
        icon: Flag,
        action: () => {
          done();
          triage(id, { priority: p }, `Priority set to ${p}`);
        },
      });
    }
    out.push({
      id: 'close',
      label: 'Close conversation',
      icon: Check,
      featured: true,
      keyAction: 'conversation.close',
      action: () => {
        done();
        triage(id, { status: 'closed' }, 'Closed');
        advance();
      },
    });
    for (const preset of SNOOZE_PRESETS) {
      out.push({
        id: `snooze-${preset.key}`,
        label: `Snooze until ${preset.label}`,
        icon: Clock,
        action: () => {
          done();
          triage(
            id,
            { status: 'snoozed', snoozedUntil: preset.until().toISOString() },
            `Snoozed until ${preset.label.toLowerCase()}`,
          );
          advance();
        },
      });
    }
    for (const t of tags) {
      const has = tagged.has(t.id);
      out.push({
        id: `tag-${t.id}`,
        label: has ? `Remove tag ${t.name}` : `Tag ${t.name}`,
        icon: Tag,
        action: () => {
          done();
          void toggleTag(id, t.id, !has).then((res) => {
            if (!res.ok) toast.error(res.error);
            else {
              undoToast(has ? `Removed ${t.name}` : `Tagged ${t.name}`, () =>
                toggleTag(id, t.id, has),
              );
              router.refresh();
            }
          });
        },
      });
    }
    out.push({
      id: 'mute',
      label: row?.mutedAt ? 'Unmute conversation' : 'Mute conversation',
      icon: BellOff,
      keyAction: 'conversation.mute',
      action: () => {
        done();
        window.dispatchEvent(new Event('comms:toggle-mute'));
      },
    });
    out.push({
      id: 'unread',
      label: 'Mark unread',
      icon: Mail,
      featured: true,
      keyAction: 'conversation.unread',
      action: () => {
        done();
        if (pathname.startsWith('/inbox/')) router.push('/inbox');
        patchRow<{ id: string; unreadCount?: number }>(id, (r) => ({
          ...r,
          unreadCount: Math.max(r.unreadCount ?? 0, 1),
        }));
        void markUnread(id).then((res) => {
          if (!res.ok) toast.error(res.error);
        });
      },
    });
    for (const m of macros) {
      out.push({
        id: `macro-${m.id}`,
        label: `Macro: ${m.name}`,
        sub:
          [m.shortcut ? `/${m.shortcut}` : '', ...(m.summary ?? [])].filter(Boolean).join(' · ') ||
          undefined,
        icon: m.summary?.includes('Sends') ? Send : FileText,
        action: () => {
          done();
          window.dispatchEvent(new CustomEvent('comms:insert-macro', { detail: m.id }));
        },
      });
    }
    return out;
    // `open` is a dependency so labels (Mute/Unmute, Tag/Remove tag) are read
    // fresh each time the palette opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, agents, tags, macros, me, open, pathname]);

  const q = parsed.text.trim().toLowerCase();
  const typed = q.length > 0 || parsed.applied.length > 0;
  // Nothing typed: what you ran last comes first (from every command, not
  // just the featured few), then the featured thread actions, then the rest.
  const recentItems: Item[] = typed
    ? []
    : withRecentsFirst([...threadCommands, ...commands], recent)
        .slice(0, recent.length)
        .filter((i) => recent.includes(i.id))
        .map((i) => ({ ...i, recent: true }));
  const recentIds = new Set(recentItems.map((i) => i.id));
  const filteredThread = (
    typed
      ? threadCommands.filter((c) => matchesLabel(c.label, q))
      : threadCommands.filter((c) => c.featured)
  ).filter((c) => !recentIds.has(c.id));
  const filteredCommands = (
    q.length < 2 && parsed.applied.length === 0
      ? commands
      : commands.filter((c) => matchesLabel(c.label, q))
  ).filter((c) => !recentIds.has(c.id));

  // When operators are present, offer "show me that filtered list" as the top hit.
  const filterHref = parsed.applied.length > 0 ? searchFiltersToHref(parsed, tagNameToId) : null;
  const filterItem: Item[] = filterHref
    ? [
        {
          id: 'apply-filters',
          label: `Filter inbox — ${parsed.applied.join(', ')}`,
          icon: ListFilter,
          action: () => nav(filterHref),
        },
      ]
    : [];
  const hitItems: Item[] = hits.map((h) => ({
    id: `conv-${h.id}`,
    label: h.title,
    sub: `#${h.number}${h.preview ? ` · ${h.preview}` : ''}`,
    icon: MessageSquare,
    action: () => nav(`/inbox/${h.id}`),
  }));
  const items = [
    ...filterItem,
    ...recentItems,
    ...filteredThread,
    ...filteredCommands,
    ...hitItems,
  ];
  const run = (it: Item) => {
    // Searches are not commands; remembering them would crowd out the
    // commands people actually repeat.
    if (!it.id.startsWith('conv-') && it.id !== 'apply-filters') rememberRecent(it.id);
    it.action();
  };

  useEffect(() => {
    setActive(0);
  }, [query, hits.length]);

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => Math.min(a + 1, items.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const it = items[active];
      if (it) run(it);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="top-[18%] max-w-lg translate-y-0 gap-0 overflow-hidden p-0">
        <DialogTitle className="sr-only">Command palette</DialogTitle>
        <div className="border-border-strong flex items-center gap-2.5 border-b border-dashed px-3.5">
          <Search className="text-muted-foreground h-[15px] w-[15px] shrink-0" />
          <input
            aria-label="Search commands and conversations"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder={
              activeId
                ? 'Search, or act on this thread: assign, priority, snooze, tag…'
                : 'Search, or try tag:billing  status:open  is:unread'
            }
            className="placeholder:text-muted-foreground/70 h-[52px] w-full bg-transparent text-[13.5px] outline-none focus-visible:ring-0 focus-visible:ring-offset-0"
          />
          <kbd className="bg-secondary text-muted-foreground shrink-0 rounded border px-1.5 py-0.5 text-[10px]">
            ESC
          </kbd>
        </div>
        <div className="max-h-80 overflow-y-auto p-1.5">
          {items.length === 0 ? (
            <p className="text-muted-foreground px-3 py-8 text-center text-[13px]">No results.</p>
          ) : (
            items.map((it, i) => {
              const Icon = it.icon;
              const selected = i === active;
              return (
                <button
                  key={it.id}
                  onClick={() => run(it)}
                  onMouseEnter={() => setActive(i)}
                  className={cn(
                    'relative flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] transition-colors duration-100',
                    selected ? 'bg-accent text-foreground' : 'text-foreground hover:bg-accent/60',
                  )}
                >
                  <Icon
                    className={cn(
                      'h-4 w-4 shrink-0',
                      selected ? 'text-foreground' : 'text-muted-foreground',
                    )}
                  />
                  <span className="shrink-0 font-medium">{it.label}</span>
                  {it.recent && (
                    <History
                      className="text-muted-foreground/60 h-3 w-3 shrink-0"
                      aria-label="Recent"
                    />
                  )}
                  {it.sub && (
                    <span
                      className={cn(
                        'ml-auto truncate text-[11.5px]',
                        selected ? 'text-muted-foreground' : 'text-muted-foreground/70',
                      )}
                    >
                      {it.sub}
                    </span>
                  )}
                  {it.keyAction && keymap[it.keyAction]?.[0] && (
                    <span
                      className={cn(
                        'flex shrink-0 scale-90 items-center gap-1 opacity-80',
                        !it.sub && 'ml-auto',
                      )}
                    >
                      <BindingKeys binding={keymap[it.keyAction]![0]!} isMac={isMac} />
                    </span>
                  )}
                </button>
              );
            })
          )}
        </div>
        <div className="bg-surface-sunken text-muted-foreground flex items-center gap-3 border-t px-3.5 py-2 text-[10.5px]">
          <span className="flex items-center gap-1">
            <kbd className="bg-surface rounded border px-1">↑</kbd>
            <kbd className="bg-surface rounded border px-1">↓</kbd>
            navigate
          </span>
          <span className="flex items-center gap-1">
            <kbd className="bg-surface rounded border px-1">↵</kbd>
            open
          </span>
        </div>
      </DialogContent>
    </Dialog>
  );
}
