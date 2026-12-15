import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import {
  getDb,
  closeDb,
  sql,
  inboxes,
  contacts,
  contactIdentities,
  conversations,
  messages,
  attachments,
} from '@comms/db';
import { resetDatabase } from '../../../../packages/db/test/support/reset.js';
import { listConversations, RECENCY_MS } from '../../src/server/queries';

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
  await db
    .insert(contactIdentities)
    .values({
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
