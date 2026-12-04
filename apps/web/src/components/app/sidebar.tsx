'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { useLiveCounts, useLiveViewCounts } from '@/lib/live-store';
import { setFolderHrefs } from '@/lib/folder-nav';
import { usePathname, useSearchParams } from 'next/navigation';
import {
  Inbox,
  Users,
  Settings,
  Hash,
  Search,
  Plus,
  Filter,
  Clock,
  Check,
  Pencil,
  CalendarClock,
  Sparkles,
  Layers,
  BarChart3,
  Megaphone,
} from 'lucide-react';
import { Logo } from '@/components/brand';
import { UserMenu } from '@/components/app/user-menu';
import { NotificationsBell } from '@/components/app/notifications-bell';
import { NewConversationButton } from '@/components/inbox/new-conversation';
import { SidebarResizer, useSidebarWidth } from '@/components/app/sidebar-resizer';
import { motion } from '@/components/ui/motion';
import { cn } from '@/lib/utils';

type NavItem = { href: string; label: string; icon: React.ElementType; count?: number };

/**
 * Active navigation state is a shared `layoutId` pill that slides between rows
 * rather than a background that pops on and off. It costs nothing and is the
 * clearest "this was designed" signal in the whole shell.
 */
function NavRow({
  href,
  active,
  icon: Icon,
  label,
  count,
  dot,
}: {
  href: string;
  active: boolean;
  icon?: React.ElementType;
  label: string;
  count?: number;
  dot?: { color: string; connected: boolean };
}) {
  return (
    <Link
      href={href}
      className={cn(
        'type-item group relative flex items-center gap-2.5 rounded-lg px-2.5 py-[7px] transition-colors duration-150',
        active ? 'text-foreground' : 'text-muted-foreground hover:text-foreground font-normal',
      )}
    >
      {active ? (
        <motion.span
          layoutId="nav-active"
          className="bg-accent shadow-xs ring-border-strong/40 absolute inset-0 -z-10 rounded-lg ring-1 ring-inset"
          transition={{ type: 'spring', stiffness: 500, damping: 38 }}
        />
      ) : (
        <span className="group-hover:bg-accent/60 absolute inset-0 -z-10 rounded-lg bg-transparent transition-colors duration-150" />
      )}

      {Icon && <Icon className="h-[15px] w-[15px] shrink-0" />}
      {dot && (
        <span
          className={cn('h-2 w-2 shrink-0 rounded-full', !dot.connected && 'opacity-35')}
          style={{ backgroundColor: dot.color }}
          title={dot.connected ? 'Connected' : 'Not connected'}
        />
      )}
      <span className="flex-1 truncate">{label}</span>
      {count ? (
        <span
          className={cn(
            'tabular shrink-0 font-mono text-[11px] tracking-tight transition-colors',
            active ? 'text-foreground/80' : 'text-muted-foreground/70',
          )}
        >
          {count > 99 ? '99+' : count}
        </span>
      ) : null}
    </Link>
  );
}

function SectionLabel({
  children,
  action,
}: {
  children: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between px-2.5 pb-1.5 pt-5 first:pt-1">
      <span className="type-micro text-muted-foreground/70">{children}</span>
      {action}
    </div>
  );
}

export function Sidebar({
  user,
  counts: serverCounts,
  inboxes,
  views: serverViews = [],
  features = {},
}: {
  user: { name?: string | null; email?: string | null; image?: string | null };
  counts: {
    open: number;
    mine: number;
    unassigned: number;
    snoozed: number;
    closed: number;
    drafts: number;
    pending: number;
  };
  inboxes: { id: string; name: string; color: string; connected: boolean }[];
  views?: { id: string; name: string; href: string; count: number }[];
  /** Optional features that are switched on AND that this person may open. */
  features?: { reports?: boolean; campaigns?: boolean };
}) {
  // Badges follow realtime patches rather than waiting for a page render.
  const counts = useLiveCounts(serverCounts);
  const views = useLiveViewCounts(serverViews);
  // `g 1` … `g 9` jump to these, top to bottom.
  useEffect(() => setFolderHrefs(serverViews.map((v) => v.href)), [serverViews]);
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const activeInbox = searchParams.get('inbox');
  const onInbox = pathname === '/inbox' || pathname.startsWith('/inbox/');
  const { width, setWidth, dragging, setDragging, persist } = useSidebarWidth();

  // Snoozed and Closed are folders, not filters: a conversation you snoozed is
  // gone from the inbox until it wakes, and this is where it went. Their counts
  // are deliberately not badged like unread work — they are archives, and a
  // permanent "812" next to Closed is noise.
  const nav: NavItem[] = [
    { href: '/inbox', label: 'Inbox', icon: Inbox, count: counts.open },
    { href: '/inbox?assignee=me', label: 'Assigned to me', icon: Users, count: counts.mine },
    {
      href: '/inbox?assignee=unassigned',
      label: 'Unassigned',
      icon: Hash,
      count: counts.unassigned,
    },
    // Drafts is listed only when you have one — an empty folder that is always
    // there is chrome, one that appears is a reminder.
    ...(counts.drafts > 0
      ? [{ href: '/inbox?status=drafts', label: 'Drafts', icon: Pencil, count: counts.drafts }]
      : []),
    { href: '/inbox?status=snoozed', label: 'Snoozed', icon: Clock, count: counts.snoozed },
    { href: '/inbox?status=closed', label: 'Closed', icon: Check },
    // Not a folder of conversations, but it belongs beside them: it answers
    // "what happens next" and nothing else in the app does.
    { href: '/scheduled', label: 'Scheduled', icon: CalendarClock, count: counts.pending },
    { href: '/ask', label: 'Ask your messages', icon: Sparkles },
    // Optional features: they only take up a row once someone switched them on.
    ...(features.reports ? [{ href: '/reports', label: 'Reports', icon: BarChart3 }] : []),
    ...(features.campaigns ? [{ href: '/campaigns', label: 'Campaigns', icon: Megaphone }] : []),
  ];

  return (
    <aside
      // The custom property carries the user's width so it can apply at md+
      // only — an inline `width` would also shrink the mobile drawer, which
      // is a full-height slide-over and not theirs to resize.
      style={{ '--sidebar-w': `${width}px` } as React.CSSProperties}
      // No width transition on purpose: the stored width is only known after
      // mount, so an animated one would visibly slide the whole shell open on
      // every page load. Dragging wants instant anyway.
      className="border-border-strong bg-background relative flex h-full w-[248px] shrink-0 flex-col border-r border-dashed md:w-[var(--sidebar-w)]"
    >
      <SidebarResizer
        width={width}
        onWidth={setWidth}
        onCommit={persist}
        dragging={dragging}
        onDraggingChange={setDragging}
      />
      <div className="flex h-[52px] items-center justify-between px-3.5">
        <Logo size="sm" />
        <div className="flex items-center gap-0.5">
          <NewConversationButton />
          <button
            type="button"
            onClick={() => window.dispatchEvent(new Event('comms:open-command'))}
            className="text-muted-foreground hover:bg-accent hover:text-foreground rounded-md p-1.5 transition-all duration-150 active:scale-95"
            aria-label="Search (⌘K)"
            title="Search (⌘K)"
          >
            <Search className="h-[15px] w-[15px]" />
          </button>
          <NotificationsBell />
        </div>
      </div>

      <nav className="flex-1 space-y-0.5 overflow-y-auto px-2 pb-2">
        <SectionLabel>Conversations</SectionLabel>
        {nav.map((item) => {
          const isAll = item.href === '/inbox';
          // Without the status check the Inbox row stayed lit while standing
          // in Snoozed or Closed, so two rows looked selected at once.
          const active = !item.href.startsWith('/inbox')
            ? pathname.startsWith(item.href)
            : isAll
              ? onInbox &&
                !activeInbox &&
                !searchParams.get('assignee') &&
                !searchParams.get('status')
              : pathname === '/inbox' && searchParams.toString() === item.href.split('?')[1];
          return (
            <NavRow
              key={item.label}
              href={item.href}
              active={Boolean(active)}
              icon={item.icon}
              label={item.label}
              count={item.count}
            />
          );
        })}

        <SectionLabel
          action={
            <button
              type="button"
              onClick={() => window.dispatchEvent(new Event('comms:new-folder'))}
              title="New folder"
              aria-label="New folder"
              className="text-muted-foreground/70 hover:text-foreground rounded p-0.5 transition-colors"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          }
        >
          Folders
        </SectionLabel>
        {views.length === 0 ? (
          // An empty section that still shows how to fill it — the folders
          // feature being invisible until you had one was how nobody found it.
          <Link
            href="/inbox"
            onClick={() => window.dispatchEvent(new Event('comms:new-folder'))}
            className="type-item border-border-strong text-muted-foreground hover:border-brand/40 hover:bg-brand-muted/50 hover:text-brand flex items-center gap-2.5 rounded-lg border border-dashed px-2.5 py-2 transition-colors"
          >
            <Plus className="h-[15px] w-[15px]" />
            New folder
          </Link>
        ) : (
          views.map((v) => (
            <NavRow
              key={v.id}
              href={v.href}
              active={pathname === '/inbox' && searchParams.toString() === v.href.split('?')[1]}
              icon={Filter}
              label={v.name}
              count={v.count}
            />
          ))
        )}

        <SectionLabel
          action={
            <Link
              href="/settings/inboxes"
              title="Connect a number"
              className="text-muted-foreground/70 hover:text-foreground rounded p-0.5 transition-colors"
            >
              <Plus className="h-3.5 w-3.5" />
            </Link>
          }
        >
          Channels
        </SectionLabel>

        {inboxes.length === 0 ? (
          <Link
            href="/settings/inboxes"
            className="border-border-strong type-item text-muted-foreground hover:border-brand/40 hover:bg-brand-muted/50 hover:text-brand flex items-center gap-2.5 rounded-lg border border-dashed px-2.5 py-2 transition-colors"
          >
            <Plus className="h-[15px] w-[15px]" />
            Connect a number
          </Link>
        ) : (
          <>
            {/* The unified view: every number in one stream. Only earns a row
                once there is more than one number to unify. Never marked
                active — the Inbox row above already lights for the unified
                view, and one `layoutId` pill cannot be in two places. */}
            {inboxes.length > 1 && (
              <NavRow
                href="/inbox"
                active={false}
                icon={Layers}
                label="All numbers"
                count={counts.open}
              />
            )}
            {inboxes.map((i) => (
              <NavRow
                key={i.id}
                href={`/inbox?inbox=${i.id}`}
                active={Boolean(onInbox && activeInbox === i.id)}
                label={i.name}
                dot={{ color: i.color, connected: i.connected }}
              />
            ))}
          </>
        )}

        <SectionLabel>Workspace</SectionLabel>
        {/* One row. The admin panel lives inside Settings, under Instance —
            the main nav is for conversations, not for the machine room. */}
        <NavRow
          href="/settings"
          active={pathname.startsWith('/settings')}
          icon={Settings}
          label="Settings"
        />
      </nav>

      <div className="border-t p-1.5">
        <UserMenu user={user} />
      </div>
    </aside>
  );
}
