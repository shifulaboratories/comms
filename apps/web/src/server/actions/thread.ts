'use server';

import { getMessages } from '@/server/queries';
import { toThreadMessage } from '@/server/thread-messages';
import { requireDbUser, requireUser } from '@/lib/session';
import { loadThreadPage } from '@/server/thread-page';
import type { ThreadPageData } from '@/components/inbox/thread-view';
import type { ThreadMessage } from '@/components/inbox/message-thread';

export interface EarlierMessages {
  messages: ThreadMessage[];
  /** Pass back as `before` for the page above this one; null at the start. */
  cursor: string | null;
}

/**
 * The page of a thread above `before`. `all` reads the rest of the history in
 * one go — what find-in-conversation needs to search everything.
 */
export async function loadEarlierMessages(
  conversationId: string,
  before: string,
  opts: { all?: boolean } = {},
): Promise<EarlierMessages> {
  await requireUser();
  const at = new Date(before);
  if (Number.isNaN(at.getTime())) return { messages: [], cursor: null };
  const page = await getMessages(conversationId, {
    before: at,
    limit: opts.all ? 5000 : undefined,
  });
  return {
    messages: page.messages.map(toThreadMessage),
    cursor: page.cursor ? page.cursor.toISOString() : null,
  };
}

/**
 * The conversation screen's data, for drawing a thread in the browser
 * without a page render (j/k warms the neighbours with this).
 */
export async function fetchThreadPage(conversationId: string): Promise<ThreadPageData | null> {
  const user = await requireDbUser();
  return loadThreadPage(conversationId, user);
}
