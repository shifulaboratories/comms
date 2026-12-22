import { beforeEach, afterAll, describe, expect, it } from 'vitest';
import {
  apiTokens,
  closeDb,
  contacts,
  conversations,
  eq,
  getDb,
  inboxes,
  messages,
  users,
  webhookDeliveries,
  webhookEndpoints,
} from '@comms/db';
import { getRedis } from '@comms/core';
import { resetDatabase } from '../../../db/test/support/reset.js';
import { createHookSubscription, deleteHookSubscription, deliverWebhook } from '../../src/webhooks';
import { exampleEvent, sampleEvents, toPublicEvents } from '../../src/events';

/**
 * The automation foundation against a real database: the new public events,
 * REST hook subscriptions (Zapier/Make/n8n) and their clean-up rules.
 */
const db = getDb();
beforeEach(async () => {
  await resetDatabase(db);
  await getRedis().flushdb();
});
afterAll(async () => {
  await closeDb();
  getRedis().disconnect();
});

async function seed() {
  const [user] = await db
    .insert(users)
    .values({ email: `admin-${Math.random().toString(36).slice(2)}@shop.test`, name: 'Alex' })
    .returning();
  const [inbox] = await db.insert(inboxes).values({ name: 'Support', isDefault: true }).returning();
  const [contact] = await db.insert(contacts).values({ displayName: 'Jamie' }).returning();
  const [conv] = await db
    .insert(conversations)
    .values({
      inboxId: inbox!.id,
      contactId: contact!.id,
      providerChatGuid: 'iMessage;-;+15555550123',
      lastMessageAt: new Date(),
    })
    .returning();
  const [token] = await db
    .insert(apiTokens)
    .values({ userId: user!.id, name: 'zapier', tokenHash: 'h', prefix: 'p', access: 'read' })
    .returning();
  return { user: user!, inbox: inbox!, contact: contact!, conv: conv!, token: token! };
}

describe('new public events', () => {
  it('turns an internal note into note.created (and keeps notes out of message.*)', async () => {
    const { conv, user } = await seed();
    const [note] = await db
      .insert(messages)
      .values({
        conversationId: conv.id,
        direction: 'outbound',
        authorType: 'agent',
        body: 'Called them back',
        isPrivateNote: true,
        authorUserId: user.id,
      })
      .returning();
    const events = await toPublicEvents({
      type: 'message.created',
      conversationId: conv.id,
      messageId: note!.id,
    });
    expect(events.map((e) => e.type)).toEqual(['note.created']);
    expect(events[0]!.data.message?.text).toBe('Called them back');
    expect(events[0]!.data.conversation?.contact?.name).toBe('Jamie');
  });

  it('emits message.failed once per failed outbound message', async () => {
    const { conv } = await seed();
    const [m] = await db
      .insert(messages)
      .values({
        conversationId: conv.id,
        direction: 'outbound',
        authorType: 'agent',
        body: 'Hi',
        status: 'sent',
      })
      .returning();
    const rt = { type: 'message.updated', conversationId: conv.id, messageId: m!.id };
    expect(await toPublicEvents(rt)).toEqual([]); // delivered/read ticks stay quiet
    await db
      .update(messages)
      .set({ status: 'failed', error: 'Not registered with iMessage.' })
      .where(eq(messages.id, m!.id));
    const first = await toPublicEvents(rt);
    expect(first.map((e) => e.type)).toEqual(['message.failed']);
    expect(first[0]!.data.message?.error).toBe('Not registered with iMessage.');
    expect(await toPublicEvents(rt)).toEqual([]); // a second update doesn't repeat it
  });

  it('emits assigned and tagged from conversation changes', async () => {
    const { conv, user } = await seed();
    const rt = { type: 'conversation.updated', conversationId: conv.id };
    expect(await toPublicEvents(rt)).toEqual([]); // first sighting records a baseline
    await db.update(conversations).set({ assigneeId: user.id }).where(eq(conversations.id, conv.id));
    const events = await toPublicEvents(rt);
    expect(events.map((e) => e.type)).toEqual(['conversation.updated', 'conversation.assigned']);
    expect(events[1]!.data.conversation?.assignee?.name).toBe('Alex');
  });

  it('emits contact events', async () => {
    const { contact } = await seed();
    const events = await toPublicEvents({ type: 'contact.updated', contactId: contact.id });
    expect(events.map((e) => e.type)).toEqual(['contact.updated']);
    expect(events[0]!.data.contact?.name).toBe('Jamie');
  });

  it('builds samples from real data, or an example on an empty workspace', async () => {
    const empty = await sampleEvents('message.received');
    expect(empty).toEqual([exampleEvent('message.received', new Date(empty[0]!.createdAt))]);
    const { conv } = await seed();
    await db
      .insert(messages)
      .values({
        conversationId: conv.id,
        direction: 'inbound',
        authorType: 'contact',
        body: 'Where is my order?',
      });
    const real = await sampleEvents('message.received');
    expect(real).toHaveLength(1);
    expect(real[0]!.data.message?.text).toBe('Where is my order?');
  });
});

describe('REST hook subscriptions', () => {
  const event = exampleEvent('message.received');

  it('subscribes, delivers signed events and unsubscribes only for its own token', async () => {
    const { user, token } = await seed();
    const sub = await createHookSubscription({
      url: 'https://hooks.zapier.com/hooks/standard/1/abc',
      events: ['message.received'],
      source: 'zapier',
      ownerTokenId: token.id,
      userId: user.id,
    });
    expect(sub.ok).toBe(true);
    if (!sub.ok) return;
    expect(sub.endpoint.source).toBe('zapier');
    expect(sub.endpoint.description).toBe('Zapier subscription');

    const seen: { url: string; headers: Headers }[] = [];
    const f = (async (url: string, init: RequestInit) => {
      seen.push({ url, headers: new Headers(init.headers) });
      return new Response('{}', { status: 200 });
    }) as unknown as typeof fetch;
    await deliverWebhook(sub.endpoint.id, event, 1, false, f);
    expect(seen[0]!.url).toBe('https://hooks.zapier.com/hooks/standard/1/abc');
    expect(seen[0]!.headers.get('comms-signature')).toMatch(/t=\d+,v1=/);

    expect(await deleteHookSubscription(sub.endpoint.id, 'some-other-token')).toBe(false);
    expect(await deleteHookSubscription(sub.endpoint.id, token.id)).toBe(true);
  });

  it('removes a hook when the receiver answers 410 Gone', async () => {
    const { user, token } = await seed();
    const sub = await createHookSubscription({
      url: 'https://hook.make.com/xyz',
      events: ['*'],
      source: 'make',
      ownerTokenId: token.id,
      userId: user.id,
    });
    if (!sub.ok) throw new Error(sub.error);
    const gone = (async () => new Response('', { status: 410 })) as unknown as typeof fetch;
    expect(await deliverWebhook(sub.endpoint.id, event, 1, false, gone)).toEqual({
      ok: true,
      status: 410,
    });
    expect(await db.select().from(webhookEndpoints)).toEqual([]);
  });

  it('removes a hook once its token is revoked, without calling out', async () => {
    const { user, token } = await seed();
    const sub = await createHookSubscription({
      url: 'https://n8n.example.com/webhook/1',
      events: ['message.received'],
      source: 'n8n',
      ownerTokenId: token.id,
      userId: user.id,
    });
    if (!sub.ok) throw new Error(sub.error);
    await db.update(apiTokens).set({ revokedAt: new Date() }).where(eq(apiTokens.id, token.id));
    let called = false;
    const f = (async () => {
      called = true;
      return new Response('{}');
    }) as unknown as typeof fetch;
    await deliverWebhook(sub.endpoint.id, event, 1, false, f);
    expect(called).toBe(false);
    expect(await db.select().from(webhookEndpoints)).toEqual([]);
    expect(await db.select().from(webhookDeliveries)).toEqual([]);
  });

  it('rejects unknown events and non-https URLs', async () => {
    const { user, token } = await seed();
    const base = { source: 'zapier', ownerTokenId: token.id, userId: user.id };
    expect(
      await createHookSubscription({ ...base, url: 'http://x.test/h', events: ['message.received'] }),
    ).toEqual({ ok: false, error: 'Webhook URLs must use https.' });
    expect(
      await createHookSubscription({ ...base, url: 'https://x.test/h', events: ['nope'] }),
    ).toEqual({ ok: false, error: 'Unknown event "nope".' });
    expect(await createHookSubscription({ ...base, url: 'https://x.test/h', events: [] })).toEqual({
      ok: false,
      error: 'Pick at least one event.',
    });
  });
});
