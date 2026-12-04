import { Suspense } from 'react';
import { resolvePreferences } from '@comms/db';
import { requireDbUser } from '@/lib/session';
import {
  loadWorkingSet,
  listInboxes,
  listTags,
  listAgents,
  listSavedViews,
  myPinnedConversationIds,
} from '@/server/queries';
import { myDraftConversationIds } from '@/server/actions/drafts';
import { ConversationListPane, type SectionFilters } from '@/components/inbox/conversation-list';
import { CachedListPane } from '@/components/inbox/cached-list';
import { InboxPane } from '@/components/inbox/inbox-pane';
import { InboxLinkInterceptor } from '@/components/inbox/inbox-link-interceptor';
import { TagQuickPicker } from '@/components/inbox/tag-quick-picker';
import { NewFolderDialog } from '@/components/inbox/new-folder';

export const dynamic = 'force-dynamic';

export default async function InboxLayout({ children }: { children: React.ReactNode }) {
  const user = await requireDbUser();
  const prefs = resolvePreferences(user.preferences);
  const [inboxRows, tagRows, agentRows, viewRows, draftIds, pinnedIds] = await Promise.all([
    listInboxes(),
    listTags(),
    listAgents(),
    listSavedViews(user.id),
    myDraftConversationIds(user.id),
    myPinnedConversationIds(user.id),
  ]);

  const paneProps = {
    currentUserId: user.id,
    currentUserName: user.name ?? 'You',
    showChannels: inboxRows.length > 1,
    allTags: tagRows.map((t) => ({ id: t.id, name: t.name, color: t.color })),
    agents: agentRows.map((a) => ({ id: a.id, name: a.name, email: a.email })),
    inboxes: inboxRows.map((i) => ({ id: i.id, name: i.name })),
    // Every folder, not just the sections: the pane needs the sidebar ones
    // too, to resolve `?view=` for rules a URL cannot spell.
    folders: viewRows.map((v) => ({
      id: v.id,
      name: v.name,
      display: v.display,
      filters: (v.filters ?? {}) as SectionFilters,
    })),
    draftConversationIds: draftIds,
    pinnedConversationIds: pinnedIds,
    pinnedFirst: prefs.pinnedFirst,
  };

  return (
    <div className="flex h-full min-h-0 flex-1">
      {/* The working set is the slow part. Everything else on the page can
          draw without it, and the list draws from this browser's local copy
          until it lands. */}
      <Suspense fallback={<CachedListPane {...paneProps} />}>
        <WorkingSetList userId={user.id} paneProps={paneProps} />
      </Suspense>
      <div className="flex min-w-0 flex-1 flex-col">
        <InboxPane hasConnection={inboxRows.some((i) => i.connections.length > 0)}>
          {children}
        </InboxPane>
      </div>
      <InboxLinkInterceptor fullscreen={prefs.inboxLayout === 'fullscreen'} enabled />
      <TagQuickPicker
        allTags={tagRows.map((t) => ({ id: t.id, name: t.name, color: t.color }))}
      />
      <NewFolderDialog
        tags={tagRows.map((t) => ({ id: t.id, name: t.name, color: t.color }))}
        inboxes={inboxRows.map((i) => ({ id: i.id, name: i.name }))}
        agents={agentRows.map((a) => ({ id: a.id, name: a.name, email: a.email }))}
      />
    </div>
  );
}

/**
 * Load the working set once; the pane filters and sorts it client-side so
 * every filter change is instant. Scrolling past it pages in more.
 */
async function WorkingSetList({
  userId,
  paneProps,
}: {
  userId: string;
  paneProps: Omit<React.ComponentProps<typeof ConversationListPane>, 'conversations'>;
}) {
  const conversations = await loadWorkingSet(userId);
  return <ConversationListPane {...paneProps} conversations={conversations} />;
}
