'use server';

import { and, eq, or } from '@comms/db';
import { savedViews } from '@comms/db';
import { db } from '@/server/db';
import {
  listConversations,
  type ConversationFilter,
  type ConversationListItem,
} from '@/server/queries';
import { findSearchMatches } from '@/server/search';
import { requireDbUser } from '@/lib/session';

/** Rows per "load more". */
const PAGE = 50;

export interface ConversationPage {
  rows: ConversationListItem[];
  /** False once the filter has nothing older (or newer) left. */
  hasMore: boolean;
}

/**
 * The next page of the inbox list beyond what the browser already holds,
 * with the same filter the list is showing.
 *
 * The browser keeps a working set and filters it locally (instant), so this
 * is only for reaching past it: scrolling to the bottom of a long folder.
 */
export async function loadConversationPage(input: {
  filter: Omit<ConversationFilter, 'currentUserId' | 'ids' | 'limit' | 'page'>;
  /** A folder whose rule has no URL spelling (`?view=`). */
  viewId?: string | null;
  after?: { at: string; id: string } | null;
  direction?: 'older' | 'newer';
}): Promise<ConversationPage> {
  const user = await requireDbUser();
  // Rule-based folders only arrive through `viewId`, read from the database:
  // a raw query tree from the browser is not something to trust.
  const { query: _query, pinnedOnly: _pinned, ...flat } = input.filter;
  let filter: ConversationFilter = flat;
  if (input.viewId) {
    const view = await db.query.savedViews.findFirst({
      where: and(
        eq(savedViews.id, input.viewId),
        or(eq(savedViews.ownerUserId, user.id), eq(savedViews.isShared, true)),
      ),
    });
    if (!view) return { rows: [], hasMore: false };
    filter = { ...filter, ...(view.filters as ConversationFilter) };
  }
  const rows = await listConversations({
    ...filter,
    currentUserId: user.id,
    limit: PAGE + 1,
    page: {
      direction: input.direction ?? 'older',
      at: input.after?.at,
      id: input.after?.id,
    },
  });
  return { rows: rows.slice(0, PAGE), hasMore: rows.length > PAGE };
}

/**
 * Full list rows for a search across the whole archive: message bodies,
 * names, titles and phone numbers. The list's own search only sees the rows
 * it has loaded; this finds the rest.
 */
export async function searchConversationRows(term: string): Promise<ConversationListItem[]> {
  const user = await requireDbUser();
  const q = term.trim();
  if (q.length < 2) return [];
  const matches = await findSearchMatches(q, 50);
  if (matches.length === 0) return [];
  return listConversations({
    status: 'all',
    ids: matches.map((m) => m.id),
    currentUserId: user.id,
  });
}
