import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import {
  getDb,
  closeDb,
  sql,
  eq,
  inboxes,
  contacts,
  contactIdentities,
  conversations,
  messages,
  attachments,
} from '@comms/db';
import { resetDatabase } from '../../../../packages/db/test/support/reset.js';
import { hasMediaCondition, listConversations, RECENCY_MS } from '../../src/server/queries';

/**
 * The inbox list query: its paging, the media flags it carries on every row,
 * and that Postgres reads the first page straight off the recency index
 * rather than joining a whole folder and sorting it.
 */
vi.mock('@/auth', () => ({ auth: async () => null }));

const db = getDb();
let inboxId: string;

beforeEach(async () => {
  await resetDatabase(db);
  const [i] = await db.insert(inboxes).values({ name: 'Support' }).returning();
  inboxId = i!.id;
});
afterAll(() => closeDb());

async function conversation(n: number, lastMessageAt: Date) {
  const [contact] = await db
    .insert(contacts)
    .values({ displayName: `Person ${n}` })
    .returning();
  await db.insert(contactIdentities).values({
    contactId: contact!.id,
    kind: 'phone',
    value: `+1555000${String(n).padStart(4, '0')}`,
  });
  const [conv] = await db
    .insert(conversations)
    .values({
      inboxId,
      contactId: contact!.id,
      providerChatGuid: `iMessage;-;${n}`,
      status: 'open',
      lastMessageAt,
    })
    .returning();
  return conv!;
}

describe('listConversations', () => {
  it('pages through every row exactly once, even when rows share a millisecond', async () => {
    // Five rows in one millisecond (at microsecond precision apart) and five
    // spread out: the cursor has to break ties by id, not lose them.
    const base = Date.UTC(2026, 0, 1, 12);
    for (let i = 0; i < 5; i++) await conversation(i, new Date(base));
    for (let i = 5; i < 10; i++) await conversation(i, new Date(base - i * 60_000));
    await db.execute(
      sql`update conversations set last_message_at = last_message_at + (random() * 900 || ' microseconds')::interval
          where last_message_at = ${new Date(base).toISOString()}::timestamptz`,
    );

    const seen: string[] = [];
    let after: { at: string; id: string } | undefined;
    for (let guard = 0; guard < 10; guard++) {
      const rows = await listConversations({
        status: 'active',
        limit: 3,
        page: { direction: 'older', ...after },
      });
      if (rows.length === 0) break;
      seen.push(...rows.map((r) => r.id));
      const last = rows[rows.length - 1]!;
      after = { at: (last.lastMessageAt ?? last.createdAt).toISOString(), id: last.id };
    }
    expect(seen).toHaveLength(10);
    expect(new Set(seen).size).toBe(10);
  });

  it('carries the contact’s numbers and media flags on each row', async () => {
    const conv = await conversation(1, new Date());
    const [m] = await db
      .insert(messages)
      .values({
        conversationId: conv.id,
        direction: 'inbound',
        authorType: 'contact',
        body: 'see https://example.com',
        status: 'delivered',
      })
      .returning();
    await db.insert(attachments).values({ messageId: m!.id, mimeType: 'image/jpeg' });

    const [row] = await listConversations({ status: 'active', page: { direction: 'older' } });
    expect(row!.contact?.identities?.[0]?.value).toBe('+15550000001');
    expect(row!.hasPhoto).toBe(true);
    expect(row!.hasAttachment).toBe(true);
    expect(row!.hasVoice).toBe(false);
    expect(row!.hasLink).toBe(true);
  });

  it('keeps media flags right when a message moves to another conversation', async () => {
    const from = await conversation(1, new Date());
    const to = await conversation(2, new Date());
    const [m] = await db
      .insert(messages)
      .values({ conversationId: from.id, direction: 'inbound', authorType: 'contact' })
      .returning();
    await db.insert(attachments).values({ messageId: m!.id, mimeType: 'image/jpeg' });

    // What merging two copies of a chat does.
    await db
      .update(messages)
      .set({ conversationId: to.id })
      .where(eq(messages.conversationId, from.id));
    await db.delete(conversations).where(eq(conversations.id, from.id));

    expect(await db.select().from(attachments)).toHaveLength(1);
    const [row] = await listConversations({ status: 'all', ids: [to.id] });
    expect(row!.hasPhoto).toBe(true);
    expect(await listConversations({ status: 'all', has: 'photo' })).toHaveLength(1);
  });

  it('flags a thread as read with no reply only when nothing came in after the read', async () => {
    const at = (min: number) => new Date(Date.UTC(2026, 0, 1, 12, min));
    const say = (
      conversationId: string,
      min: number,
      over: Partial<typeof messages.$inferInsert>,
    ) =>
      db.insert(messages).values({
        conversationId,
        direction: 'outbound',
        authorType: 'agent',
        createdAt: at(min),
        ...over,
      });
    const inbound = { direction: 'inbound', authorType: 'contact' } as const;
    const flag = async (id: string) =>
      (await listConversations({ status: 'all', ids: [id] }))[0]!.readNoReply;

    const waiting = await conversation(1, new Date());
    await say(waiting.id, 0, inbound);
    await say(waiting.id, 1, { readAt: at(2) });
    expect(await flag(waiting.id)).toBe(true);
    // A system line isn't the customer writing back.
    await say(waiting.id, 3, { direction: 'inbound', authorType: 'system' });
    expect(await flag(waiting.id)).toBe(true);
    await say(waiting.id, 4, inbound);
    expect(await flag(waiting.id)).toBe(false);

    // Never wrote in at all, and read what we sent.
    const cold = await conversation(2, new Date());
    await say(cold.id, 0, { readAt: at(1) });
    expect(await flag(cold.id)).toBe(true);

    // Unread, a note, a tapback, a system line: none of them count.
    const none = await conversation(3, new Date());
    await say(none.id, 0, {});
    await say(none.id, 1, { readAt: at(2), isPrivateNote: true });
    await say(none.id, 2, { readAt: at(3), reactionType: 'love' });
    await say(none.id, 3, { readAt: at(4), authorType: 'system' });
    expect(await flag(none.id)).toBe(false);
  });

  it('answers "has a link" from its own index', async () => {
    const text = await db.transaction(async (tx) => {
      await tx.execute(sql`set local enable_seqscan = off`);
      const plan = await tx.execute<{ 'QUERY PLAN': string }>(
        sql`explain select ${hasMediaCondition('link', { perRow: true })} from conversations`,
      );
      return plan.rows.map((r) => r['QUERY PLAN']).join('\n');
    });
    expect(text).toContain('messages_link_idx');
  });

  it('reads the first page off the recency index', async () => {
    for (let i = 0; i < 20; i++) await conversation(i, new Date(Date.now() - i * 1000));
    await db.execute(sql`analyze conversations`);
    // Make a sequential scan look as expensive as it is on a big archive, so
    // the plan reflects whether the index is usable, not this table's size.
    // The list's own ordering expression: if it drifts from the index's
    // definition, Postgres can no longer use the index and this fails.
    const text = await db.transaction(async (tx) => {
      await tx.execute(sql`set local enable_seqscan = off`);
      const plan = await tx.execute<{ 'QUERY PLAN': string }>(
        sql`explain select id from conversations order by ${RECENCY_MS} desc, id desc limit 5`,
      );
      return plan.rows.map((r) => r['QUERY PLAN']).join('\n');
    });
    expect(text).toContain('conversations_recency_idx');
  });
});
