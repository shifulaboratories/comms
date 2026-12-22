import {
  and,
  asc,
  chatPeople,
  chatThreads,
  eq,
  getDb,
  sql,
  users,
  type ChatThread,
} from '@comms/db';
import type { ExternalPerson, ThreadRef } from './types.js';

/** Chat → Comms: which conversation, and on whose behalf. */

export async function findChatThread(
  installationId: string,
  ref: ThreadRef,
): Promise<ChatThread | null> {
  const row = await getDb().query.chatThreads.findFirst({
    where: and(
      eq(chatThreads.installationId, installationId),
      eq(chatThreads.channelId, ref.channelId),
      eq(chatThreads.threadId, ref.threadId),
    ),
  });
  return row ?? null;
}

export type ResolvedPerson =
  | { ok: true; userId: string }
  | { ok: false; name: string | null; email: string | null };

/**
 * The active Comms teammate behind a chat user. An admin's choice always wins;
 * otherwise the email the chat tool vouches for is matched, and matched again
 * each time until it succeeds, so inviting someone to Comms is enough.
 */
export async function resolveChatPerson(
  installationId: string,
  externalId: string,
  fetchPerson: () => Promise<ExternalPerson>,
): Promise<ResolvedPerson> {
  const db = getDb();
  const key = and(
    eq(chatPeople.installationId, installationId),
    eq(chatPeople.externalId, externalId),
  );
  const known = await db.query.chatPeople.findFirst({ where: key });
  if (known?.userId) {
    const user = await db.query.users.findFirst({
      where: eq(users.id, known.userId),
      columns: { id: true, status: true },
    });
    if (user?.status === 'active') return { ok: true, userId: user.id };
    return { ok: false, name: known.name, email: known.email };
  }
  if (known?.linkedBy === 'admin') return { ok: false, name: known.name, email: known.email };

  const person = await fetchPerson();
  const user = person.email
    ? await db.query.users.findFirst({
        where: and(sql`lower(${users.email}) = ${person.email}`, eq(users.status, 'active')),
        columns: { id: true },
      })
    : undefined;
  const values = {
    name: person.name,
    email: person.email,
    userId: user?.id ?? null,
    linkedBy: user ? ('email' as const) : null,
  };
  await db
    .insert(chatPeople)
    .values({ installationId, externalId, ...values })
    .onConflictDoUpdate({
      target: [chatPeople.installationId, chatPeople.externalId],
      set: values,
      // An admin may have linked them while we were asking the chat tool.
      setWhere: sql`${chatPeople.linkedBy} is distinct from 'admin'`,
    });
  return user ? { ok: true, userId: user.id } : { ok: false, ...person };
}

export interface ChatPersonView {
  id: string;
  name: string | null;
  email: string | null;
  userId: string | null;
  linkedBy: 'email' | 'admin' | null;
}

/** Everyone who has replied or pressed a button in a mirrored thread. */
export async function listChatPeople(installationId: string): Promise<ChatPersonView[]> {
  return getDb()
    .select({
      id: chatPeople.id,
      name: chatPeople.name,
      email: chatPeople.email,
      userId: chatPeople.userId,
      linkedBy: chatPeople.linkedBy,
    })
    .from(chatPeople)
    .where(eq(chatPeople.installationId, installationId))
    .orderBy(asc(chatPeople.name));
}

/** `userId` null means "nobody", and stays that way. */
export async function linkChatPerson(personId: string, userId: string | null): Promise<boolean> {
  const rows = await getDb()
    .update(chatPeople)
    .set({ userId, linkedBy: 'admin' })
    .where(eq(chatPeople.id, personId))
    .returning({ id: chatPeople.id });
  return rows.length > 0;
}
