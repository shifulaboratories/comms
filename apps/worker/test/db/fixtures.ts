import { beforeEach, afterAll } from 'vitest';
import {
  getDb,
  closeDb,
  inboxes,
  channelConnections,
  eq,
  messages,
  conversations,
} from '@comms/db';
import { encryptSecret, getRedis, loadConfig, type BBMessage } from '@comms/core';
import { resetDatabase } from '../../../../packages/db/test/support/reset.js';

/** Empty the database and Redis before each test; close both after the file. Call once per file, at the top. */
export function useCleanDatabase() {
  beforeEach(async () => {
    await resetDatabase(getDb());
    await getRedis().flushdb();
  });
  afterAll(async () => {
    await closeDb();
    getRedis().disconnect();
  });
}

/** An inbox with one BlueBubbles Mac behind it, as after the setup wizard. */
export async function makeInbox(opts: { serverUrl?: string; password?: string } = {}) {
  const db = getDb();
  const [inbox] = await db.insert(inboxes).values({ name: 'Support', isDefault: true }).returning();
  const [connection] = await db
    .insert(channelConnections)
    .values({
      inboxId: inbox!.id,
      serverUrl: opts.serverUrl ?? 'http://127.0.0.1:1',
      credentialsEncrypted: encryptSecret(opts.password ?? 'bb-password', loadConfig().appSecret),
      webhookSecret: 'whsec',
      status: 'connected',
    })
    .returning();
  return { inbox: inbox!, connection: connection! };
}

let n = 0;

/** A BlueBubbles `new-message` payload from (or to) one person. */
export function bbMessage(
  from: string,
  text: string | null,
  extra: Partial<BBMessage> = {},
): BBMessage {
  n++;
  return {
    guid: `msg-${n}-${Math.random().toString(36).slice(2)}`,
    text,
    isFromMe: false,
    handle: { address: from, service: 'iMessage' },
    chats: [
      {
        guid: `iMessage;-;${from}`,
        chatIdentifier: from,
        displayName: '',
        participants: [{ address: from, service: 'iMessage' }],
        style: 45,
      },
    ],
    attachments: [],
    dateCreated: Date.now(),
    ...extra,
  } as BBMessage;
}

export async function conversationFor(inboxId: string, address: string) {
  return getDb().query.conversations.findFirst({
    where: (c, { and }) =>
      and(eq(c.inboxId, inboxId), eq(c.providerChatGuid, `iMessage;-;${address}`)),
  });
}

export async function messagesIn(conversationId: string) {
  return getDb().query.messages.findMany({
    where: eq(messages.conversationId, conversationId),
    orderBy: (m, { asc }) => [asc(m.createdAt)],
  });
}

export { conversations };
