import 'server-only';
import { eq } from '@comms/db';
import { conversations } from '@comms/db';
import { db } from '@/server/db';
import { getConversation } from '@/server/queries';
import { ToolError } from './protocol';
import { parseConversationRef } from './refs';

/** A conversation by id, "#1042" or 1042, or null. */
export async function findConversation(ref: string) {
  const parsed = parseConversationRef(ref);
  if ('id' in parsed) return getConversation(parsed.id);
  const row = await db.query.conversations.findFirst({
    where: eq(conversations.number, parsed.number),
    columns: { id: true },
  });
  return row ? getConversation(row.id) : null;
}

/** The same, as a ToolError the model can act on when nothing matches. */
export async function requireConversation(ref: string) {
  const conv = await findConversation(ref);
  if (!conv) {
    throw new ToolError(
      `No conversation "${ref}". Pass an id from list_conversations or a ticket number like "#1042".`,
    );
  }
  return conv;
}
