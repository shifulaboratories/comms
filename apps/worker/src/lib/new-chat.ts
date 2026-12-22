import { and, conversations, eq, getDb, inArray, isNotNull, isNull, messages, ne } from '@comms/db';
import { logger, publishEvent } from '@comms/core';

const log = logger.child({ module: 'new-chat' });

type Conversation = typeof conversations.$inferSelect;
type Message = typeof messages.$inferSelect;

/**
 * Set on a conversation Comms opened on someone else's behalf (GoHighLevel,
 * HubSpot): the person to open the chat with, until the Mac has done so.
 */
export function newChatAddress(conv: Pick<Conversation, 'metadata'>): string | null {
  const v = (conv.metadata as { newChat?: { address?: unknown } }).newChat?.address;
  return typeof v === 'string' ? v : null;
}

/** Is the text that opens the chat still on its way? */
export async function openerPending(conversationId: string): Promise<boolean> {
  const row = await getDb().query.messages.findFirst({
    where: and(
      eq(messages.conversationId, conversationId),
      eq(messages.direction, 'outbound'),
      inArray(messages.status, ['queued', 'sending']),
      isNotNull(messages.body),
      ne(messages.authorType, 'system'),
    ),
    columns: { id: true },
  });
  return Boolean(row);
}

/**
 * The Mac opened the chat: keep its id for every later message.
 *
 * The Mac also announces the new message by webhook, and when that id differs
 * from our placeholder, the announcement can win the race and file the text
 * under a second conversation. Then ours takes that chat over and the empty
 * twin goes. Changes `conv` too: the caller is still using it.
 */
export async function adoptChat(
  conv: Conversation,
  msg: Pick<Message, 'id' | 'body'>,
  chatGuid: string | undefined,
): Promise<void> {
  const db = getDb();
  const guid = chatGuid || conv.providerChatGuid;
  await db.transaction(async (tx) => {
    const twin =
      guid === conv.providerChatGuid
        ? undefined
        : await tx.query.conversations.findFirst({
            where: and(
              eq(conversations.inboxId, conv.inboxId),
              eq(conversations.providerChatGuid, guid),
            ),
          });
    if (twin) {
      const [echo] = await tx
        .select()
        .from(messages)
        .where(
          and(
            eq(messages.conversationId, twin.id),
            eq(messages.authorType, 'external'),
            eq(messages.body, msg.body ?? ''),
          ),
        )
        .limit(1);
      if (echo) {
        await tx.delete(messages).where(eq(messages.id, echo.id));
        await tx
          .update(messages)
          .set({ providerMessageGuid: echo.providerMessageGuid })
          .where(and(eq(messages.id, msg.id), isNull(messages.providerMessageGuid)));
      }
      await tx
        .update(messages)
        .set({ conversationId: conv.id })
        .where(eq(messages.conversationId, twin.id));
      await tx.delete(conversations).where(eq(conversations.id, twin.id));
      log.info({ conversationId: conv.id }, 'joined a new chat with its echo');
    }
    const { newChat: _done, ...metadata } = conv.metadata;
    await tx
      .update(conversations)
      .set({ providerChatGuid: guid, metadata })
      .where(eq(conversations.id, conv.id));
    conv.providerChatGuid = guid;
    conv.metadata = metadata;
  });
  await publishEvent({
    type: 'conversation.updated',
    conversationId: conv.id,
    inboxId: conv.inboxId,
  });
}
