import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import type { Job } from 'bullmq';
import { DelayedError } from 'bullmq';
import { getDb, eq, messages, contacts, conversations, channelConnections } from '@comms/db';
import { encryptSecret, loadConfig, type OutboundJob } from '@comms/core';
import { processOutbound } from '../../src/processors/outbound.js';
import { ingestNewMessage } from '../../src/lib/ingest.js';
// The same stand-in BlueBubbles server the browser end-to-end test uses.
import { startFakeBlueBubbles } from '../../../../e2e/fake-bluebubbles.mjs';
import { useCleanDatabase, makeInbox, bbMessage, conversationFor, messagesIn } from './fixtures.js';

const ALICE = '+15551230001';
/** A port nothing listens on: what a sleeping Mac looks like from here. */
const ASLEEP = 'http://127.0.0.1:9';

useCleanDatabase();

let bb: Awaited<ReturnType<typeof startFakeBlueBubbles>>;
beforeAll(async () => {
  bb = await startFakeBlueBubbles();
});
afterAll(() => bb.close());
beforeEach(() => {
  bb.sent.length = 0;
});

/** What BullMQ hands the processor, minus everything it doesn't use. */
function fakeJob(data: OutboundJob, opts: { ageMs?: number } = {}) {
  return {
    data,
    timestamp: Date.now() - (opts.ageMs ?? 0),
    moveToDelayed: vi.fn(async () => {}),
  } as unknown as Job<OutboundJob> & { moveToDelayed: ReturnType<typeof vi.fn> };
}

/** A customer has written in, and an agent's reply is queued for them. */
async function queuedReply(text: string, opts: { serverUrl?: string } = {}) {
  const { inbox, connection } = await makeInbox({
    serverUrl: opts.serverUrl ?? bb.url,
    password: bb.password,
  });
  await ingestNewMessage(connection.id, bbMessage(ALICE, 'hi, can I change my order?'));
  const conv = (await conversationFor(inbox.id, ALICE))!;
  const [msg] = await getDb()
    .insert(messages)
    .values({
      conversationId: conv.id,
      direction: 'outbound',
      authorType: 'agent',
      body: text,
      status: 'queued',
      tempGuid: `temp-${Math.random().toString(36).slice(2)}`,
    })
    .returning();
  return {
    inbox,
    connection,
    conv,
    msg: msg!,
    job: fakeJob({ messageId: msg!.id, connectionId: connection.id }),
  };
}

const reload = (id: string) => getDb().query.messages.findFirst({ where: eq(messages.id, id) });

describe('sending a reply', () => {
  it('delivers it through BlueBubbles and marks it sent', async () => {
    const { conv, msg, job } = await queuedReply('Sure, what would you like to change?');
    await processOutbound(job);

    expect(bb.sent).toEqual([
      expect.objectContaining({
        chatGuid: conv.providerChatGuid,
        tempGuid: msg.tempGuid,
        message: 'Sure, what would you like to change?',
      }),
    ]);
    const after = await reload(msg.id);
    expect(after).toMatchObject({ status: 'sent', error: null });
    expect(after!.providerMessageGuid).toBeTruthy();
    expect(after!.sentAt).toBeInstanceOf(Date);
  });

  it('does not duplicate the message when BlueBubbles echoes it back', async () => {
    const { connection, conv, msg, job } = await queuedReply('On its way');
    await processOutbound(job);
    const sent = await reload(msg.id);

    // BlueBubbles then fires `new-message` for our own send.
    await ingestNewMessage(
      connection.id,
      bbMessage(ALICE, 'On its way', {
        guid: sent!.providerMessageGuid!,
        isFromMe: true,
        tempGuid: msg.tempGuid!,
      }),
    );
    const outbound = (await messagesIn(conv.id)).filter((m) => m.direction === 'outbound');
    expect(outbound.map((m) => m.id)).toEqual([msg.id]);
  });

  it('sends nothing twice when the job runs again', async () => {
    const { msg, job } = await queuedReply('Once only');
    await processOutbound(job);
    await processOutbound(job);
    expect(bb.sent).toHaveLength(1);
    expect((await reload(msg.id))!.status).toBe('sent');
  });

  it('never sends an internal note', async () => {
    const { msg, job } = await queuedReply('note to self');
    await getDb().update(messages).set({ isPrivateNote: true }).where(eq(messages.id, msg.id));
    await processOutbound(job);
    expect(bb.sent).toHaveLength(0);
  });

  it('refuses to message a contact who replied STOP', async () => {
    const { conv, msg, job } = await queuedReply('Special offer!');
    await getDb()
      .update(contacts)
      .set({ optedOutAt: new Date() })
      .where(eq(contacts.id, conv.contactId!));
    await processOutbound(job);

    expect(bb.sent).toHaveLength(0);
    expect(await reload(msg.id)).toMatchObject({ status: 'failed' });
    expect((await reload(msg.id))!.error).toMatch(/opted out/);
  });

  it('keeps the reply waiting while the Mac is asleep, instead of failing it', async () => {
    const { msg, job } = await queuedReply('Back soon', { serverUrl: ASLEEP });
    await expect(processOutbound(job, 'token')).rejects.toBeInstanceOf(DelayedError);

    expect(job.moveToDelayed).toHaveBeenCalledOnce();
    const [until] = job.moveToDelayed.mock.calls[0]!;
    expect(until).toBeGreaterThan(Date.now());
    const after = await reload(msg.id);
    expect(after!.status).toBe('queued');
    expect(after!.error).toMatch(/^Waiting to send/);
  });

  it('gives up after a day of the Mac being unreachable', async () => {
    const { msg, connection } = await queuedReply('Hello?', { serverUrl: ASLEEP });
    const job = fakeJob(
      { messageId: msg.id, connectionId: connection.id },
      { ageMs: 25 * 3_600_000 },
    );
    await expect(processOutbound(job, 'token')).rejects.toThrow(/Gave up after 24h/);
    expect(job.moveToDelayed).not.toHaveBeenCalled();
    expect((await reload(msg.id))!.status).toBe('failed');
  });

  it('fails over to a backup Mac on the same number', async () => {
    const { inbox, conv, msg, job, connection } = await queuedReply('From the backup', {
      serverUrl: ASLEEP,
    });
    const db = getDb();
    await db
      .update(channelConnections)
      .set({ address: 'shop@example.test', status: 'disconnected' })
      .where(eq(channelConnections.id, connection.id));
    const [backup] = await db
      .insert(channelConnections)
      .values({
        inboxId: inbox.id,
        serverUrl: bb.url,
        credentialsEncrypted: encryptSecret(bb.password, loadConfig().appSecret),
        webhookSecret: 'whsec-2',
        status: 'connected',
        // A heartbeat within the last few minutes is what makes a Mac a candidate.
        lastHeartbeatAt: new Date(),
        address: 'shop@example.test',
        priority: 1,
      })
      .returning();

    await processOutbound(job);

    expect(bb.sent).toHaveLength(1);
    const after = await reload(msg.id);
    expect(after).toMatchObject({ status: 'sent' });
    expect(after!.metadata).toMatchObject({ sentVia: backup!.id, failover: true });
    // Same number: the conversation stays on its home Mac for when it wakes.
    const c = await db.query.conversations.findFirst({ where: eq(conversations.id, conv.id) });
    expect(c!.connectionId).toBe(connection.id);
  });
});
