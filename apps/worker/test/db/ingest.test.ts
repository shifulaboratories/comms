import { describe, it, expect } from 'vitest';
import { getDb, eq, conversations, contacts, messages, attachments } from '@comms/db';
import { attachmentsQueue } from '@comms/core';
import { ingestNewMessage, ingestUpdatedMessage } from '../../src/lib/ingest.js';
import { useCleanDatabase, makeInbox, bbMessage, conversationFor, messagesIn } from './fixtures.js';

const ALICE = '+15551230001';

useCleanDatabase();

/** Receiving: a BlueBubbles webhook becomes conversations, contacts and messages. */
describe('ingesting a new message', () => {
  it('opens a conversation for someone new, with them as its contact', async () => {
    const { inbox, connection } = await makeInbox();
    await ingestNewMessage(connection.id, bbMessage(ALICE, 'hi, are you open today?'));

    const conv = await conversationFor(inbox.id, ALICE);
    expect(conv).toMatchObject({
      status: 'open',
      isGroup: false,
      unreadCount: 1,
      lastMessagePreview: 'hi, are you open today?',
      connectionId: connection.id,
      // BlueBubbles sends '' for unnamed chats; that must not become a blank title.
      title: null,
    });
    expect(conv!.contactId).toBeTruthy();
    expect(conv!.lastInboundAt).toBeInstanceOf(Date);

    const [msg] = await messagesIn(conv!.id);
    expect(msg).toMatchObject({
      direction: 'inbound',
      authorType: 'contact',
      authorContactId: conv!.contactId,
      body: 'hi, are you open today?',
      status: 'delivered',
    });
  });

  it('stores a message once even when the webhook is delivered twice', async () => {
    const { inbox, connection } = await makeInbox();
    const payload = bbMessage(ALICE, 'once');
    await ingestNewMessage(connection.id, payload);
    await ingestNewMessage(connection.id, payload);

    const conv = await conversationFor(inbox.id, ALICE);
    expect(await messagesIn(conv!.id)).toHaveLength(1);
    expect(conv!.unreadCount).toBe(1);
  });

  it('keeps one conversation per chat and counts unread messages', async () => {
    const { inbox, connection } = await makeInbox();
    await ingestNewMessage(connection.id, bbMessage(ALICE, 'one'));
    await ingestNewMessage(connection.id, bbMessage(ALICE, 'two'));
    await ingestNewMessage(connection.id, bbMessage('+15551230002', 'someone else'));

    const all = await getDb().select().from(conversations);
    expect(all).toHaveLength(2);
    const conv = await conversationFor(inbox.id, ALICE);
    expect(conv).toMatchObject({ unreadCount: 2, lastMessagePreview: 'two' });
  });

  it('pulls a closed or snoozed conversation back into the inbox', async () => {
    const { inbox, connection } = await makeInbox();
    await ingestNewMessage(connection.id, bbMessage(ALICE, 'first'));
    const conv = await conversationFor(inbox.id, ALICE);

    await getDb()
      .update(conversations)
      .set({ status: 'snoozed', snoozedUntil: new Date(Date.now() + 86_400_000) })
      .where(eq(conversations.id, conv!.id));
    await ingestNewMessage(connection.id, bbMessage(ALICE, 'hello??'));
    expect(await conversationFor(inbox.id, ALICE)).toMatchObject({
      status: 'open',
      snoozedUntil: null,
    });

    await getDb()
      .update(conversations)
      .set({ status: 'closed' })
      .where(eq(conversations.id, conv!.id));
    await ingestNewMessage(connection.id, bbMessage(ALICE, 'one more thing'));
    expect((await conversationFor(inbox.id, ALICE))!.status).toBe('open');
  });

  it('never counts a muted conversation as unread', async () => {
    const { inbox, connection } = await makeInbox();
    await ingestNewMessage(connection.id, bbMessage(ALICE, 'first'));
    const conv = await conversationFor(inbox.id, ALICE);
    await getDb()
      .update(conversations)
      .set({ mutedAt: new Date(), unreadCount: 0 })
      .where(eq(conversations.id, conv!.id));

    await ingestNewMessage(connection.id, bbMessage(ALICE, 'second'));
    expect(await conversationFor(inbox.id, ALICE)).toMatchObject({
      unreadCount: 0,
      lastMessagePreview: 'second',
    });
  });

  it('honours STOP and START from the contact', async () => {
    const { inbox, connection } = await makeInbox();
    await ingestNewMessage(connection.id, bbMessage(ALICE, 'hello'));
    await ingestNewMessage(connection.id, bbMessage(ALICE, ' STOP '));

    const conv = await conversationFor(inbox.id, ALICE);
    const contact = () =>
      getDb().query.contacts.findFirst({ where: eq(contacts.id, conv!.contactId!) });
    expect((await contact())!.optedOutAt).toBeInstanceOf(Date);
    const notes = (await messagesIn(conv!.id)).filter((m) => m.authorType === 'system');
    expect(notes.at(-1)!.body).toMatch(/opted out/);

    await ingestNewMessage(connection.id, bbMessage(ALICE, 'start'));
    expect((await contact())!.optedOutAt).toBeNull();

    // Only an exact keyword counts, not a sentence that contains one.
    await ingestNewMessage(connection.id, bbMessage(ALICE, 'please stop the delivery'));
    expect((await contact())!.optedOutAt).toBeNull();
  });

  it('reconciles the echo of our own reply instead of storing it twice', async () => {
    const { inbox, connection } = await makeInbox();
    await ingestNewMessage(connection.id, bbMessage(ALICE, 'hi'));
    const conv = await conversationFor(inbox.id, ALICE);

    const [pending] = await getDb()
      .insert(messages)
      .values({
        conversationId: conv!.id,
        direction: 'outbound',
        authorType: 'agent',
        body: 'hello from support',
        status: 'sending',
        tempGuid: 'temp-123',
      })
      .returning();

    const echo = bbMessage(ALICE, 'hello from support', {
      isFromMe: true,
      tempGuid: 'temp-123',
      dateDelivered: Date.now(),
    });
    await ingestNewMessage(connection.id, echo);

    const rows = await messagesIn(conv!.id);
    expect(rows.filter((m) => m.direction === 'outbound')).toHaveLength(1);
    const sent = rows.find((m) => m.id === pending!.id)!;
    // The echo already carries a delivery receipt, so the status says so too.
    expect(sent).toMatchObject({ status: 'delivered', providerMessageGuid: echo.guid });
    expect(sent.deliveredAt).toBeInstanceOf(Date);
  });

  it('records a reply sent from the iPhone as an external message', async () => {
    const { inbox, connection } = await makeInbox();
    await ingestNewMessage(connection.id, bbMessage(ALICE, 'hi'));
    await ingestNewMessage(
      connection.id,
      bbMessage(ALICE, 'typed on my phone', { isFromMe: true }),
    );

    const conv = await conversationFor(inbox.id, ALICE);
    const last = (await messagesIn(conv!.id)).at(-1)!;
    expect(last).toMatchObject({
      direction: 'outbound',
      authorType: 'external',
      authorContactId: null,
      status: 'sent',
    });
    // Our own message is not something to read.
    expect(conv).toMatchObject({ unreadCount: 1, lastMessagePreview: 'typed on my phone' });
  });

  it('treats a tapback as a reaction, not as new traffic', async () => {
    const { inbox, connection } = await makeInbox();
    const original = bbMessage(ALICE, 'see you at 5');
    await ingestNewMessage(connection.id, original);
    const before = await conversationFor(inbox.id, ALICE);
    await getDb()
      .update(conversations)
      .set({ status: 'closed' })
      .where(eq(conversations.id, before!.id));

    await ingestNewMessage(
      connection.id,
      bbMessage(ALICE, 'Loved “see you at 5”', {
        associatedMessageType: 2000,
        associatedMessageGuid: original.guid,
      } as never),
    );

    const after = await conversationFor(inbox.id, ALICE);
    expect(after).toMatchObject({
      status: 'closed',
      unreadCount: before!.unreadCount,
      lastMessagePreview: 'see you at 5',
    });
    const reaction = (await messagesIn(after!.id)).at(-1)!;
    expect(reaction).toMatchObject({ reactionType: 'love', associatedMessageGuid: original.guid });
  });

  it('attaches an SMS text tapback to the message it quotes', async () => {
    const { inbox, connection } = await makeInbox();
    const original = bbMessage(ALICE, 'not home!', { isFromMe: true });
    await ingestNewMessage(connection.id, original);
    await ingestNewMessage(connection.id, bbMessage(ALICE, 'Liked “not home!”'));

    const conv = await conversationFor(inbox.id, ALICE);
    const reaction = (await messagesIn(conv!.id)).at(-1)!;
    expect(reaction).toMatchObject({ reactionType: 'like', associatedMessageGuid: original.guid });
  });

  it('stores attachments as pending and queues their download', async () => {
    const { inbox, connection } = await makeInbox();
    await ingestNewMessage(
      connection.id,
      bbMessage(ALICE, null, {
        attachments: [
          { guid: 'att-1', mimeType: 'image/jpeg', transferName: 'IMG_1.jpg', totalBytes: 2048 },
        ],
      }),
    );

    const conv = await conversationFor(inbox.id, ALICE);
    expect(conv!.lastMessagePreview).toBe('📎 Attachment');
    const [msg] = await messagesIn(conv!.id);
    const rows = await getDb().select().from(attachments).where(eq(attachments.messageId, msg!.id));
    expect(rows).toMatchObject([
      { providerAttachmentGuid: 'att-1', status: 'pending', mimeType: 'image/jpeg' },
    ]);
    const jobs = await attachmentsQueue().getJobs(['waiting', 'delayed', 'prioritized']);
    expect(jobs.map((j) => j.data.attachmentId)).toContain(rows[0]!.id);
    await attachmentsQueue().close();
  });

  it('skips a message that names no chat', async () => {
    const { connection } = await makeInbox();
    await ingestNewMessage(connection.id, bbMessage(ALICE, 'lost', { chats: [] }));
    expect(await getDb().select().from(messages)).toHaveLength(0);
  });
});

describe('ingesting an updated message', () => {
  it('records delivery, reads and edits', async () => {
    const { inbox, connection } = await makeInbox();
    const original = bbMessage(ALICE, 'we open at 9', { isFromMe: true });
    await ingestNewMessage(connection.id, original);

    await ingestUpdatedMessage(connection.id, { ...original, dateDelivered: Date.now() });
    const conv = await conversationFor(inbox.id, ALICE);
    expect((await messagesIn(conv!.id))[0]!.status).toBe('delivered');

    await ingestUpdatedMessage(connection.id, {
      ...original,
      text: 'we open at 10',
      dateRead: Date.now(),
      dateEdited: Date.now(),
    });
    expect((await messagesIn(conv!.id))[0]).toMatchObject({
      status: 'read',
      body: 'we open at 10',
      isEdited: true,
    });
  });

  it('stores an update for a message it never saw as a new message', async () => {
    const { inbox, connection } = await makeInbox();
    await ingestUpdatedMessage(connection.id, bbMessage(ALICE, 'arrived late'));
    const conv = await conversationFor(inbox.id, ALICE);
    expect(await messagesIn(conv!.id)).toHaveLength(1);
  });
});
