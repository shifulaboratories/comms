import { describe, it, expect, beforeAll, afterAll, beforeEach, vi, afterEach } from 'vitest';
import type { Job } from 'bullmq';
import { DelayedError } from 'bullmq';
import { getDb, eq, messages, channelConnections } from '@comms/db';
import {
  BlueBubblesClient,
  BlueBubblesError,
  maintenanceQueue,
  type InboundJob,
  type MaintenanceJob,
  type OutboundJob,
} from '@comms/core';
import { processOutbound } from '../../src/processors/outbound.js';
import { processInbound } from '../../src/processors/inbound.js';
import { processMaintenance } from '../../src/processors/maintenance.js';
import { ingestNewMessage, ingestUpdatedMessage } from '../../src/lib/ingest.js';
import { startFakeBlueBubbles } from '../../../../e2e/fake-bluebubbles.mjs';
import { useCleanDatabase, makeInbox, bbMessage, conversationFor, messagesIn } from './fixtures.js';

/**
 * What happens to messages when things go wrong between Comms and the Mac:
 * receipts out of order, webhooks lost while the Mac restarts, send requests
 * that time out after the Mac already sent.
 */

const ALICE = '+15551230001';

useCleanDatabase();

let bb: Awaited<ReturnType<typeof startFakeBlueBubbles>>;
beforeAll(async () => {
  bb = await startFakeBlueBubbles();
});
afterAll(() => bb.close());
beforeEach(() => {
  bb.sent.length = 0;
  bb.history.length = 0;
  bb.forgetWebhooks();
});
afterEach(() => {
  vi.restoreAllMocks();
});

const reload = (id: string) => getDb().query.messages.findFirst({ where: eq(messages.id, id) });

function fakeJob<T>(data: T, opts: { ageMs?: number } = {}) {
  return {
    data,
    timestamp: Date.now() - (opts.ageMs ?? 0),
    moveToDelayed: vi.fn(async () => {}),
  } as unknown as Job<T> & { moveToDelayed: ReturnType<typeof vi.fn> };
}

const runMaintenance = (data: MaintenanceJob) => processMaintenance(fakeJob(data));

/** A conversation with Alice, connected to the fake Mac. */
async function withAlice() {
  const { inbox, connection } = await makeInbox({ serverUrl: bb.url, password: bb.password });
  await ingestNewMessage(connection.id, bbMessage(ALICE, 'hi there'));
  const conv = (await conversationFor(inbox.id, ALICE))!;
  return { inbox, connection, conv };
}

async function queuedReply(text: string) {
  const ctx = await withAlice();
  const [msg] = await getDb()
    .insert(messages)
    .values({
      conversationId: ctx.conv.id,
      direction: 'outbound',
      authorType: 'agent',
      body: text,
      status: 'queued',
      tempGuid: `temp-${Math.random().toString(36).slice(2)}`,
    })
    .returning();
  return {
    ...ctx,
    msg: msg!,
    job: fakeJob<OutboundJob>({ messageId: msg!.id, connectionId: ctx.connection.id }),
  };
}

const timedOut = () => new BlueBubblesError('BlueBubbles POST message/text timed out', 408);

describe('receipts', () => {
  it('never moves a read message back to delivered when receipts arrive out of order', async () => {
    const { conv, connection } = await withAlice();
    const ours = bbMessage(ALICE, 'see you at 9', { isFromMe: true });
    await ingestNewMessage(connection.id, ours);

    await ingestUpdatedMessage(connection.id, { ...ours, dateDelivered: 1, dateRead: Date.now() });
    // A late, stale snapshot that only knows about delivery.
    await ingestUpdatedMessage(connection.id, { ...ours, dateDelivered: Date.now() });

    const msg = (await messagesIn(conv.id)).find((m) => m.providerMessageGuid === ours.guid);
    expect(msg).toMatchObject({ status: 'read' });
    expect(msg!.readAt).toBeInstanceOf(Date);
  });

  it('keeps a delivery receipt that beat the send request back', async () => {
    const { connection, msg, job } = await queuedReply('Your order shipped');

    // BlueBubbles fires the echo, with delivery, before answering the send.
    const realSend = BlueBubblesClient.prototype.sendText;
    vi.spyOn(BlueBubblesClient.prototype, 'sendText').mockImplementation(async function (
      this: BlueBubblesClient,
      params,
    ) {
      const result = await realSend.call(this, params);
      await ingestNewMessage(
        connection.id,
        bbMessage(ALICE, 'Your order shipped', {
          guid: result.guid,
          isFromMe: true,
          tempGuid: params.tempGuid,
          dateDelivered: Date.now(),
        }),
      );
      return result;
    });

    await processOutbound(job);
    expect(await reload(msg.id)).toMatchObject({ status: 'delivered', error: null });
  });

  it('marks a reply failed when the Mac reports an error, and clears it if it is delivered after all', async () => {
    const { conv, connection } = await withAlice();
    const ours = bbMessage(ALICE, 'are you there?', { isFromMe: true });
    await ingestNewMessage(connection.id, ours);

    await ingestUpdatedMessage(connection.id, { ...ours, error: 22 });
    let msg = (await messagesIn(conv.id)).find((m) => m.providerMessageGuid === ours.guid);
    expect(msg).toMatchObject({ status: 'failed' });
    expect(msg!.error).toMatch(/could not deliver/);

    await ingestUpdatedMessage(connection.id, { ...ours, error: 0, dateDelivered: Date.now() });
    msg = (await messagesIn(conv.id)).find((m) => m.providerMessageGuid === ours.guid);
    expect(msg).toMatchObject({ status: 'delivered', error: null });
  });

  it('finds the reply a send error is about by its tempGuid', async () => {
    const { connection, conv } = await withAlice();
    const [row] = await getDb()
      .insert(messages)
      .values({
        conversationId: conv.id,
        direction: 'outbound',
        authorType: 'agent',
        body: 'hello',
        status: 'sent',
        tempGuid: 'temp-failing',
      })
      .returning();

    await processInbound(
      fakeJob<InboundJob>({
        connectionId: connection.id,
        type: 'message-send-error',
        data: { guid: null, tempGuid: 'temp-failing', error: 4 },
        receivedAt: Date.now(),
      }),
    );
    const after = await reload(row!.id);
    expect(after).toMatchObject({ status: 'failed' });
    expect(after!.error).toMatch(/could not deliver this message \(error 4\)/);
  });
});

describe('duplicates', () => {
  it('stores a message once when the webhook and a backfill deliver it at the same moment', async () => {
    const { conv, connection } = await withAlice();
    const payload = bbMessage(ALICE, 'racing');
    await Promise.all([
      ingestNewMessage(connection.id, payload),
      ingestNewMessage(connection.id, payload),
      ingestNewMessage(connection.id, payload),
    ]);
    const bodies = (await messagesIn(conv.id)).map((m) => m.body);
    expect(bodies.filter((b) => b === 'racing')).toHaveLength(1);
  });
});

describe('catching up after the Mac or webhook was down', () => {
  it('picks up messages that never reached the webhook', async () => {
    const { connection, conv } = await withAlice();
    await getDb()
      .update(channelConnections)
      .set({ lastSyncedAt: new Date(Date.now() - 60 * 60_000) })
      .where(eq(channelConnections.id, connection.id));

    bb.missed(ALICE, 'did you get my last text?');
    bb.missed('+15551230009', 'new customer while you were offline');
    await runMaintenance({ type: 'backfill', connectionId: connection.id });

    expect((await messagesIn(conv.id)).map((m) => m.body)).toContain('did you get my last text?');
    const other = await conversationFor(connection.inboxId, '+15551230009');
    expect(other).toMatchObject({ unreadCount: 1 });

    // Running again changes nothing.
    await runMaintenance({ type: 'backfill', connectionId: connection.id });
    expect(
      (await messagesIn(conv.id)).filter((m) => m.body === 'did you get my last text?'),
    ).toHaveLength(1);
  });

  it('reads past the first page of a busy chat', async () => {
    const { connection, conv } = await withAlice();
    const start = Date.now() - 30 * 60_000;
    for (let i = 0; i < 230; i++) bb.missed(ALICE, `missed ${i}`, start + i * 1000);
    await runMaintenance({ type: 'backfill', connectionId: connection.id, since: start - 1 });

    const bodies = (await messagesIn(conv.id)).map((m) => m.body);
    expect(bodies.filter((b) => b?.startsWith('missed '))).toHaveLength(230);
  });

  it('applies receipts that happened while the webhook was down', async () => {
    const { connection, conv } = await withAlice();
    const ours = bbMessage(ALICE, 'we close at 6', { isFromMe: true });
    await ingestNewMessage(connection.id, ours);

    // The Mac has since seen it read; Comms never heard.
    const onMac = bb.missed(ALICE, 'we close at 6');
    Object.assign(onMac, {
      guid: ours.guid,
      isFromMe: true,
      dateDelivered: Date.now(),
      dateRead: Date.now(),
    });
    await runMaintenance({ type: 'backfill', connectionId: connection.id });

    const msg = (await messagesIn(conv.id)).find((m) => m.providerMessageGuid === ours.guid);
    expect(msg).toMatchObject({ status: 'read' });
  });

  it('only moves the sync cursor once every chat was read', async () => {
    const { connection } = await withAlice();
    const cursor = new Date(Date.now() - 60 * 60_000);
    await getDb()
      .update(channelConnections)
      .set({ lastSyncedAt: cursor })
      .where(eq(channelConnections.id, connection.id));
    bb.missed(ALICE, 'one');

    vi.spyOn(BlueBubblesClient.prototype, 'getChatMessages').mockRejectedValueOnce(
      new BlueBubblesError('boom', 500),
    );
    await runMaintenance({ type: 'backfill', connectionId: connection.id });
    let row = await getDb().query.channelConnections.findFirst({
      where: eq(channelConnections.id, connection.id),
    });
    expect(row!.lastSyncedAt!.getTime()).toBe(cursor.getTime());

    await runMaintenance({ type: 'backfill', connectionId: connection.id });
    row = await getDb().query.channelConnections.findFirst({
      where: eq(channelConnections.id, connection.id),
    });
    expect(row!.lastSyncedAt!.getTime()).toBeGreaterThan(cursor.getTime());
  });

  it('re-registers the webhook when the Mac has forgotten it', async () => {
    const { connection } = await withAlice();
    const queue = maintenanceQueue();
    await queue.drain();
    await runMaintenance({ type: 'backfill', connectionId: connection.id });

    const waiting = await queue.getJobs(['waiting', 'delayed', 'prioritized']);
    expect(waiting.map((j) => j.data)).toContainEqual({
      type: 'reregister',
      connectionId: connection.id,
    });
  });
});

describe('a send that times out', () => {
  it('is not sent twice when the Mac had sent it after all', async () => {
    const { conv, msg, job } = await queuedReply('Refund is on its way');
    const realSend = BlueBubblesClient.prototype.sendText;
    const send = vi
      .spyOn(BlueBubblesClient.prototype, 'sendText')
      .mockImplementationOnce(async function (this: BlueBubblesClient, params) {
        await realSend.call(this, params); // the Mac sends it…
        throw timedOut(); // …but the answer never comes back.
      });

    await expect(processOutbound(job, 'token')).rejects.toBeInstanceOf(DelayedError);
    let row = await reload(msg.id);
    expect(row!.status).toBe('queued');
    expect(row!.metadata).toHaveProperty('sendUncertainAt');

    // The retry asks the Mac first, finds the message, and doesn't resend.
    await processOutbound(job, 'token');
    expect(send).toHaveBeenCalledTimes(1);
    expect(bb.sent).toHaveLength(1);
    row = await reload(msg.id);
    expect(row).toMatchObject({ status: 'sent', error: null });
    expect(row!.providerMessageGuid).toBeTruthy();
    expect(row!.metadata).not.toHaveProperty('sendUncertainAt');

    // And the echo a backfill finds later lands on the same row.
    await runMaintenance({ type: 'backfill', connectionId: job.data.connectionId });
    const outbound = (await messagesIn(conv.id)).filter((m) => m.direction === 'outbound');
    expect(outbound.map((m) => m.id)).toEqual([msg.id]);
  });

  it('is sent on retry when the Mac never sent it', async () => {
    const { msg, job } = await queuedReply('Second try');
    vi.spyOn(BlueBubblesClient.prototype, 'sendText').mockRejectedValueOnce(timedOut());

    await expect(processOutbound(job, 'token')).rejects.toBeInstanceOf(DelayedError);
    expect(bb.sent).toHaveLength(0);

    await processOutbound(job, 'token');
    expect(bb.sent).toHaveLength(1);
    expect(await reload(msg.id)).toMatchObject({ status: 'sent', error: null });
  });

  it('reconciles with the echo instead of storing the reply twice', async () => {
    const { conv, connection, msg, job } = await queuedReply('Echo me');
    const realSend = BlueBubblesClient.prototype.sendText;
    vi.spyOn(BlueBubblesClient.prototype, 'sendText').mockImplementationOnce(async function (
      this: BlueBubblesClient,
      params,
    ) {
      await realSend.call(this, params);
      throw timedOut();
    });
    await expect(processOutbound(job, 'token')).rejects.toBeInstanceOf(DelayedError);

    // The history API never carries the tempGuid; the backfill still matches it.
    await runMaintenance({ type: 'backfill', connectionId: connection.id });
    const outbound = (await messagesIn(conv.id)).filter((m) => m.direction === 'outbound');
    expect(outbound.map((m) => m.id)).toEqual([msg.id]);
    expect(outbound[0]).toMatchObject({ status: 'sent', error: null });

    // The parked job then finds nothing left to do.
    await processOutbound(job, 'token');
    expect(bb.sent).toHaveLength(1);
  });
});
