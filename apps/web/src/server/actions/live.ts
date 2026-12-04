'use server';

import { inArray } from '@comms/db';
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
