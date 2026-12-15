import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import { getDb, closeDb, eq, users, inboxes, contacts, conversations, messages } from '@comms/db';
import { resetDatabase } from '../../../../packages/db/test/support/reset.js';
import { runAsUser } from '../../src/lib/acting-user';
import { changesSince } from '../../src/server/actions/live';

/**
 * The server side of the local sync engine: what a browser that kept a copy
 * of the inbox gets back when it reconnects (`changesSince`).
 */
// Requests here act through a token, as MCP calls do, so no browser session
// (and none of next-auth's Next.js runtime) is involved.
vi.mock('@/auth', () => ({ auth: async () => null }));

const db = getDb();
let userId: string;
let inboxId: string;

beforeEach(async () => {
  await resetDatabase(db);
  const [u] = await db
    .insert(users)
    .values({ email: 'agent@shop.test', name: 'Agent' })
    .returning();
  const [i] = await db.insert(inboxes).values({ name: 'Support' }).returning();
  userId = u!.id;
  inboxId = i!.id;
});
afterAll(() => closeDb());

const sync = (input: Parameters<typeof changesSince>[0]) =>
  runAsUser({ userId, via: 'api_token', tokenId: 'tok_test' }, () => changesSince(input));

async function conversation(name: string) {
  const [contact] = await db.insert(contacts).values({ displayName: name }).returning();
  const [conv] = await db
    .insert(conversations)
    .values({
      inboxId,
      contactId: contact!.id,
      providerChatGuid: `iMessage;-;${name}`,
      status: 'open',
      lastMessageAt: new Date(),
    })
    .returning();
  return { contact: contact!, conv: conv! };
}

async function say(conversationId: string, body: string) {
  const [m] = await db
    .insert(messages)
    .values({
      conversationId,
      direction: 'inbound',
      authorType: 'contact',
      body,
      status: 'delivered',
    })
    .returning();
  await db
    .update(conversations)
    .set({ lastMessagePreview: body, lastMessageAt: new Date() })
    .where(eq(conversations.id, conversationId));
  return m!;
}

describe('catching up after being offline', () => {
  it('only hands back a starting point on a first visit', async () => {
    await conversation('Alice');
    const res = await sync({ since: null });
    expect(res.rows).toEqual([]);
    expect(res.more).toBe(false);
    expect(Date.parse(res.serverNow)).not.toBeNaN();
    expect(res.counts.open).toBe(1);
  });

  it('returns nothing when nothing moved', async () => {
    await conversation('Alice');
    const first = await sync({ since: null });
    const res = await sync({ since: first.serverNow });
    expect(res.rows).toEqual([]);
    expect(res.messages).toEqual({});
  });

  it('brings back the rows and messages that changed since the last catch-up', async () => {
    const alice = await conversation('Alice');
    const bob = await conversation('Bob');
    const first = await sync({ since: null });

    const msg = await say(alice.conv.id, 'is my order shipped?');
    const res = await sync({ since: first.serverNow, threadIds: [alice.conv.id, bob.conv.id] });

    expect(res.rows.map((r) => r.id)).toEqual([alice.conv.id]);
    expect(res.rows[0]).toMatchObject({ lastMessagePreview: 'is my order shipped?' });
    expect(Object.keys(res.messages)).toEqual([alice.conv.id]);
    expect(res.messages[alice.conv.id]!.map((m) => m.id)).toEqual([msg.id]);
    expect(Date.parse(res.serverNow)).toBeGreaterThanOrEqual(Date.parse(first.serverNow));
  });

  it("notices a contact's new name, which lives on the contact, not the conversation", async () => {
    const alice = await conversation('+15551230001');
    const first = await sync({ since: null });
    await db
      .update(contacts)
      .set({ displayName: 'Alice Chen' })
      .where(eq(contacts.id, alice.contact.id));
    const res = await sync({ since: first.serverNow });
    expect(res.rows.map((r) => r.id)).toEqual([alice.conv.id]);
  });

  it('only sends messages for threads the browser keeps', async () => {
    const alice = await conversation('Alice');
    const first = await sync({ since: null });
    await say(alice.conv.id, 'hello');
    const res = await sync({ since: first.serverNow, threadIds: [] });
    expect(res.rows).toHaveLength(1);
    expect(res.messages).toEqual({});
  });

  it('reports cached rows that were deleted meanwhile', async () => {
    const alice = await conversation('Alice');
    const bob = await conversation('Bob');
    await db.delete(conversations).where(eq(conversations.id, bob.conv.id));
    const res = await sync({ since: null, checkIds: [alice.conv.id, bob.conv.id] });
    expect(res.gone).toEqual([bob.conv.id]);
  });

  it('uses the database clock, so a write during the catch-up is not lost', async () => {
    const alice = await conversation('Alice');
    const first = await sync({ since: null });
    // Written after the clock was read: the next catch-up must include it.
    await say(alice.conv.id, 'are you there?');
    const second = await sync({ since: first.serverNow, threadIds: [alice.conv.id] });
    expect(second.rows).toHaveLength(1);
    const third = await sync({ since: second.serverNow, threadIds: [alice.conv.id] });
    expect(third.rows).toHaveLength(0);
  });
});
