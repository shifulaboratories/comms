'use server';

import { and, conversations, contacts, eq, gt, inArray, or, sql } from '@comms/db';
import { messages } from '@comms/db';
import { db } from '@/server/db';
import {
  inboxCounts,
  listConversations,
  listSavedViews,
  type ConversationListItem,
} from '@/server/queries';
import { pendingCount } from '@/server/actions/scheduled';
import { toThreadMessage } from '@/server/thread-messages';
import { requireDbUser } from '@/lib/session';
import type { ThreadMessage } from '@/components/inbox/message-thread';

export interface LiveDelta {
  /** Fresh list rows for the conversations that changed. */
  rows: ConversationListItem[];
  /** Asked-for ids that no longer exist. */
  gone: string[];
  counts: Awaited<ReturnType<typeof inboxCounts>> & { pending: number };
  /** Folder id → live count. */
  viewCounts: Record<string, number>;
  /** Changed or new messages, keyed by their conversation. */
  messages: Record<string, ThreadMessage[]>;
}

/**
 * Exactly what a burst of realtime events changed, instead of re-rendering
 * every server component on the page.
 *
 * One call per burst: the rows touched, the sidebar's numbers (both now a
 * single query each), and the messages named by the events.
 */
export async function liveDelta(input: {
  conversationIds: string[];
  messageIds: string[];
}): Promise<LiveDelta> {
  const user = await requireDbUser();
  const conversationIds = Array.from(new Set(input.conversationIds)).slice(0, 100);
  const messageIds = Array.from(new Set(input.messageIds)).slice(0, 500);

  const [rows, counts, pending, views, messageRows] = await Promise.all([
    conversationIds.length
      ? listConversations({ status: 'all', ids: conversationIds })
      : Promise.resolve([]),
    inboxCounts(user.id),
    pendingCount(),
    listSavedViews(user.id),
    messageIds.length
      ? db.query.messages.findMany({
          where: inArray(messages.id, messageIds),
          with: {
            attachments: true,
            authorUser: { columns: { id: true, name: true, image: true } },
          },
        })
      : Promise.resolve([]),
  ]);

  const found = new Set(rows.map((r) => r.id));
  const byConversation: Record<string, ThreadMessage[]> = {};
  for (const m of messageRows) {
    (byConversation[m.conversationId] ??= []).push(toThreadMessage(m));
  }

  return {
    rows,
    gone: conversationIds.filter((id) => !found.has(id)),
    counts: { ...counts, pending },
    viewCounts: Object.fromEntries(views.map((v) => [v.id, v.count])),
    messages: byConversation,
  };
}

export interface LocalChanges extends LiveDelta {
  /** The database's clock when the read began: the next call's `since`. */
  serverNow: string;
  /** More rows changed than one call returns; re-render from the server instead. */
  more: boolean;
}

const CHANGES_LIMIT = 500;

/**
 * What changed since the browser's local copy last caught up: list rows whose
 * conversation or contact moved, ids it holds that no longer exist, and new
 * or edited messages in the threads it keeps. With no `since` (a first
 * visit) it only hands back the clock to start from.
 *
 * The clock is the database's, read before the changes, so nothing written
 * during the read slips between two catch-ups.
 */
export async function changesSince(input: {
  since: string | null;
  /** Threads the browser keeps a copy of (their messages come back too). */
  threadIds?: string[];
  /** Rows the browser holds, to learn which were deleted. */
  checkIds?: string[];
}): Promise<LocalChanges> {
  const user = await requireDbUser();
  const [{ now }] = (await db.execute(sql`select now() as now`)).rows as [{ now: Date | string }];
  const serverNow = new Date(now).toISOString();
  const since = input.since ? new Date(input.since) : null;
  const threadIds = Array.from(new Set(input.threadIds ?? [])).slice(0, 100);
  const checkIds = Array.from(new Set(input.checkIds ?? [])).slice(0, 5000);

  const [changedIds, existing, counts, pending, views, messageRows] = await Promise.all([
    since
      ? db
          .select({ id: conversations.id })
          .from(conversations)
          .leftJoin(contacts, eq(contacts.id, conversations.contactId))
          .where(or(gt(conversations.updatedAt, since), gt(contacts.updatedAt, since)))
          .orderBy(sql`${conversations.updatedAt} desc`)
          .limit(CHANGES_LIMIT + 1)
      : Promise.resolve([]),
    checkIds.length
      ? db
          .select({ id: conversations.id })
          .from(conversations)
          .where(inArray(conversations.id, checkIds))
      : Promise.resolve([]),
    inboxCounts(user.id),
    pendingCount(),
    listSavedViews(user.id),
    since && threadIds.length
      ? db.query.messages.findMany({
          where: and(
            inArray(messages.conversationId, threadIds),
            or(gt(messages.updatedAt, since), gt(messages.createdAt, since)),
          ),
          with: {
            attachments: true,
            authorUser: { columns: { id: true, name: true, image: true } },
          },
          limit: 1000,
        })
      : Promise.resolve([]),
  ]);

  const more = changedIds.length > CHANGES_LIMIT;
  const ids = changedIds.slice(0, CHANGES_LIMIT).map((r) => r.id);
  const rows = ids.length ? await listConversations({ status: 'all', ids }) : [];
  const stillThere = new Set(existing.map((r) => r.id));
  const byConversation: Record<string, ThreadMessage[]> = {};
  for (const m of messageRows) {
    (byConversation[m.conversationId] ??= []).push(toThreadMessage(m));
  }

  return {
    serverNow,
    more,
    rows,
    gone: checkIds.filter((id) => !stillThere.has(id)),
    counts: { ...counts, pending },
    viewCounts: Object.fromEntries(views.map((v) => [v.id, v.count])),
    messages: byConversation,
  };
}
