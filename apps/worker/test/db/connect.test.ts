import { generateKeyPairSync, sign } from 'node:crypto';
import type { Server } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DelayedError } from 'bullmq';
import type { Job } from 'bullmq';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  attachments,
  connectConnections,
  connectMessages,
  connectThreads,
  contacts,
  conversations,
  eq,
  getDb,
  messages,
  pluginInstallations,
  users,
  type ConnectConnection,
} from '@comms/db';
import {
  getRedis,
  integrationsQueue,
  _resetConfigCache,
  outboundQueue,
  putObject,
  type OutboundJob,
} from '@comms/core';
import {
  accessToken,
  collectOnce,
  createHubSpotChannel,
  createZendesk,
  enableRelay,
  finishSignIn,
  getConnection,
  getLoaded,
  getRelay,
  processIntegrationJob,
  receiveGoHighLevel,
  receiveHubSpot,
  receiveZendesk,
  refreshConnectFlag,
  removeConnection,
  removeOwnApp,
  saveOwnApp,
  saveZendesk,
  setUpHubSpotChannel,
  startSignIn,
  turnOffRelay,
  updateConnection,
} from '@comms/plugins';
import { loadRelayConfig } from '../../../relay/src/config.js';
import { serveRelay } from '../../../relay/src/http.js';
import { createRelay } from '../../../relay/src/relay.js';
import { MemoryStore } from '../../../relay/src/store.js';
import { startFakeBlueBubbles } from '../../../../e2e/fake-bluebubbles.mjs';
import { ingestNewMessage } from '../../src/lib/ingest.js';
import { processOutbound } from '../../src/processors/outbound.js';
import { bbMessage, conversationFor, makeInbox, messagesIn, useCleanDatabase } from './fixtures.js';

/**
 * The whole path with only the vendors faked: a real relay over HTTP, the real
 * queues' jobs, and the stand-in BlueBubbles.
 */

vi.mock('node:dns/promises', () => ({
  lookup: async () => [{ address: '93.184.216.34', family: 4 }],
}));

const ALICE = '+15551230001';
const realFetch = globalThis.fetch;
const vendorKeys = generateKeyPairSync('ed25519');

interface Call {
  method: string;
  url: URL;
  auth: string | null;
  body: any; // eslint-disable-line @typescript-eslint/no-explicit-any
}
let calls: Call[] = [];
/** `METHOD /path-prefix` → answer. Unlisted calls get `{}`-ish defaults below. */
let answers: Record<string, (c: Call) => { status?: number; body: unknown }> = {};
let n = 0;

const vendorFetch = async (input: string | URL | Request, init: RequestInit = {}) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (['127.0.0.1', 'localhost'].includes(url.hostname)) return realFetch(input, init);
  const body =
    typeof init.body === 'string'
      ? JSON.parse(init.body)
      : init.body instanceof URLSearchParams
        ? Object.fromEntries(init.body)
        : init.body;
  const headers = new Headers(init.headers);
  const call = { method: init.method ?? 'GET', url, auth: headers.get('authorization'), body };
  calls.push(call);
  const key = Object.keys(answers).find((k) => `${call.method} ${url.pathname}`.startsWith(k));
  const res = key ? answers[key]!(call) : { body: {} };
  return new Response(JSON.stringify(res.body), { status: res.status ?? 200 });
};
const called = (prefix: string) =>
  calls.filter((c) => `${c.method} ${c.url.pathname}`.startsWith(prefix));

useCleanDatabase();

let bb: Awaited<ReturnType<typeof startFakeBlueBubbles>>;
let relayServer: Server;
let relayUrl: string;
beforeAll(async () => {
  bb = await startFakeBlueBubbles();
  vi.stubGlobal('fetch', vendorFetch);
});
afterAll(async () => {
  vi.unstubAllGlobals();
  relayServer.closeAllConnections();
  relayServer.close();
  await bb.close();
});

beforeEach(async () => {
  calls = [];
  n = 0;
  bb.sent.length = 0;
  answers = {
    'POST /oauth/token': () => ({
      body: { access_token: 'ghl-1', refresh_token: 'r1', expires_in: 86400, locationId: 'loc1' },
    }),
    'POST /oauth/2026-09/token': () => ({
      body: { access_token: 'hs-1', refresh_token: 'r1', expires_in: 1800, hub_id: 42 },
    }),
    'GET /locations/loc1': () => ({ body: { location: { name: 'Fern & Co.' } } }),
    'GET /contacts/search/duplicate': () => ({ body: { contact: { id: 'ghl-alice' } } }),
    'POST /conversations/messages/inbound': () => ({
      body: { messageId: `ghl-in-${++n}`, conversationId: 'ghl-conv' },
    }),
  };
  relayServer?.closeAllConnections();
  relayServer?.close();
  const config = loadRelayConfig({
    RELAY_PUBLIC_URL: 'https://relay.test',
    GOHIGHLEVEL_CLIENT_ID: 'id',
    GOHIGHLEVEL_CLIENT_SECRET: 'secret',
    GOHIGHLEVEL_WEBHOOK_KEYS: vendorKeys.publicKey
      .export({ type: 'spki', format: 'der' })
      .toString('base64'),
    HUBSPOT_CLIENT_ID: 'id',
    HUBSPOT_CLIENT_SECRET: 'secret',
    HUBSPOT_CHANNEL_ID: '77',
  });
  relayServer = serveRelay(createRelay({ config, store: new MemoryStore() }), {
    publicUrl: config.publicUrl,
    trustProxy: false,
  });
  await new Promise<void>((r) => relayServer.listen(0, '127.0.0.1', () => r()));
  relayUrl = `http://127.0.0.1:${(relayServer.address() as AddressInfo).port}`;
});

// ---- Driving it --------------------------------------------------------------------

/** Run everything queued, and whatever that queues, in order. Fails after 3 tries like a worker would. */
async function drain() {
  for (let round = 0; round < 40; round++) {
    const jobs = [
      ...(await integrationsQueue().getJobs(['waiting', 'delayed', 'prioritized'])),
      ...(await outboundQueue().getJobs(['waiting', 'delayed'])),
    ]
      .filter(Boolean)
      .sort((a, b) => a.timestamp + (a.opts.delay ?? 0) - (b.timestamp + (b.opts.delay ?? 0)));
    const job = jobs[0];
    if (!job) return;
    await job.remove();
    for (let attempt = 0; ; attempt++) {
      try {
        if (job.queueName.includes('outbound'))
          await processOutbound(
            {
              data: job.data,
              timestamp: job.timestamp,
              moveToDelayed: async () => {},
            } as never as Job<OutboundJob>,
            'token',
          );
        else
          await processIntegrationJob({
            data: job.data as never,
            attemptsMade: attempt,
            opts: { attempts: 3 },
          });
        break;
      } catch (err) {
        if (err instanceof DelayedError) break;
        if (job.queueName.includes('outbound') || attempt >= 2) break;
      }
    }
  }
  throw new Error('the queues never emptied');
}

/** What a browser and the vendor do between "Connect" and coming back. */
async function signIn(provider: 'gohighlevel' | 'hubspot') {
  if (!(await getRelay())) expect(await enableRelay({ url: relayUrl })).toMatchObject({ ok: true });
  const [user] = await getDb()
    .insert(users)
    .values({ email: `admin-${Math.random()}@example.com`, name: 'Admin' })
    .returning();
  const url = await startSignIn(provider, 'https://comms.test', user!.id);
  const path = new URL(url).pathname;
  const confirm = await realFetch(`${relayUrl}${path}`, { method: 'POST', redirect: 'manual' });
  const back = await realFetch(`${relayUrl}/oauth/callback?code=c&state=${path.split('/').pop()}`, {
    headers: { cookie: confirm.headers.get('set-cookie')!.split(';')[0]! },
    redirect: 'manual',
  });
  expect(back.headers.get('location')).toContain('connect=ok');
  await collectOnce((await getRelay())!, 0);
  const row = await getDb().query.connectConnections.findFirst({
    where: eq(connectConnections.provider, provider),
  });
  return row!;
}

async function goHighLevel(limits = {}) {
  const { inbox, connection: mac } = await makeInbox({ serverUrl: bb.url, password: bb.password });
  const conn = await signIn('gohighlevel');
  expect(await updateConnection(conn.id, { enabled: true, limits })).toEqual({ ok: true });
  return { inbox, mac, conn: (await getConnection(conn.id))! };
}

/** GoHighLevel asks us to send an SMS: signed webhook → relay → collected → processed. */
async function ghlSends(body: Record<string, unknown>) {
  const raw = JSON.stringify({ type: 'SMS', locationId: 'loc1', contactId: 'ghl-alice', ...body });
  const res = await realFetch(`${relayUrl}/webhooks/hl`, {
    method: 'POST',
    body: raw,
    headers: {
      'x-ghl-signature': sign(null, Buffer.from(raw), vendorKeys.privateKey).toString('base64'),
    },
  });
  expect(res.status).toBe(200);
  await collectOnce((await getRelay())!, 0);
  await drain();
}

const statuses = () =>
  called('PUT /conversations/messages/').map((c) => ({
    id: c.url.pathname.split('/')[3],
    status: c.body.status,
    error: c.body.error?.message,
  }));

describe('GoHighLevel', () => {
  it('connects switched off, named after the sub-account, and keeps tokens encrypted', async () => {
    await makeInbox();
    const conn = await signIn('gohighlevel');
    expect(conn).toMatchObject({ externalAccountId: 'loc1', label: 'Fern & Co.', enabled: false });
    expect(JSON.stringify(conn)).not.toContain('ghl-1');
    expect(await accessToken(conn)).toBe('ghl-1');
    // Off means off: nothing is texted, and GoHighLevel hears why.
    await ghlSends({ messageId: 'm1', phone: ALICE, message: 'hi' });
    expect(bb.sent).toHaveLength(0);
    expect(statuses()).toMatchObject([{ id: 'm1', status: 'failed' }]);
  });

  it('ignores a sign-in that nobody here started', async () => {
    await makeInbox();
    await enableRelay({ url: relayUrl });
    const spy = vi.spyOn(getRedis(), 'getdel').mockResolvedValueOnce(null);
    await signIn('gohighlevel').catch(() => {});
    expect(spy).toHaveBeenCalled();
    expect(await getDb().select().from(connectConnections)).toHaveLength(0);
  });

  it('answers someone who texted in, in the same conversation, once', async () => {
    const { inbox, mac } = await goHighLevel();
    await ingestNewMessage(mac.id, bbMessage(ALICE, 'Do you have ferns?'));
    await drain();

    // Their text went over to GoHighLevel as inbound.
    const [copied] = called('POST /conversations/messages/inbound');
    expect(copied!.auth).toBe('Bearer ghl-1');
    expect(copied!.body).toMatchObject({
      type: 'SMS',
      contactId: 'ghl-alice',
      message: 'Do you have ferns?',
      direction: 'inbound',
    });

    await ghlSends({ messageId: 'm1', phone: ALICE, message: 'We do!' });
    await ghlSends({ messageId: 'm1', phone: ALICE, message: 'We do!' }); // redelivered
    expect(bb.sent).toMatchObject([{ message: 'We do!', chatGuid: `iMessage;-;${ALICE}` }]);

    const conv = (await conversationFor(inbox.id, ALICE))!;
    const thread = await messagesIn(conv.id);
    expect(thread.map((m) => [m.direction, m.body, m.status])).toEqual([
      ['inbound', 'Do you have ferns?', 'delivered'],
      ['outbound', 'We do!', 'sent'],
    ]);
    // GoHighLevel wrote it, so it isn't copied back.
    expect(called('POST /conversations/messages/inbound')).toHaveLength(1);
    expect(conv).toMatchObject({ unreadCount: 0 });
    expect(conv.firstResponseAt).toBeInstanceOf(Date);
  });

  it('reports delivery, and never goes backwards', async () => {
    const { mac, inbox } = await goHighLevel();
    await ingestNewMessage(mac.id, bbMessage(ALICE, 'hi'));
    await ghlSends({ messageId: 'm1', phone: ALICE, message: 'hello' });
    expect(statuses()).toEqual([]); // "sent" is what GoHighLevel already assumes
    const conv = (await conversationFor(inbox.id, ALICE))!;
    const msg = (await messagesIn(conv.id)).at(-1)!;
    for (const status of ['read', 'delivered'] as const) {
      await getDb().update(messages).set({ status }).where(eq(messages.id, msg.id));
      await integrationsQueue().add('x', { type: 'connectMessage', messageId: msg.id });
      await drain();
    }
    expect(statuses().map((s) => s.status)).toEqual(['read']);
  });

  it('copies replies written in Comms, but no notes, old messages or codes', async () => {
    const { inbox, mac, conn } = await goHighLevel();
    await ingestNewMessage(
      mac.id,
      bbMessage(ALICE, 'from last year', { dateCreated: Date.now() - 86400_000 }),
    );
    const conv = (await conversationFor(inbox.id, ALICE))!;
    const add = async (v: Partial<typeof messages.$inferInsert>) => {
      const [m] = await getDb()
        .insert(messages)
        .values({
          conversationId: conv.id,
          direction: 'outbound',
          authorType: 'agent',
          status: 'sent',
          sentAt: new Date(),
          ...v,
        })
        .returning();
      await integrationsQueue().add('x', { type: 'connectMessage', messageId: m!.id });
    };
    await add({ body: 'reply' });
    await add({ body: 'a note', isPrivateNote: true });
    await add({ body: 'still waiting', status: 'queued', sentAt: null });
    await drain();
    await getDb().update(conversations).set({ kind: 'otp' }).where(eq(conversations.id, conv.id));
    await add({ body: 'your code is 123456', direction: 'inbound', authorType: 'contact' });
    await drain();
    expect(
      called('POST /conversations/messages/inbound').map((c) => [c.body.direction, c.body.message]),
    ).toEqual([['outbound', 'reply']]);
    expect((await getConnection(conn.id))!.lastError).toBeNull();
  });

  it('starts a conversation with someone new, and answers land in it', async () => {
    const { inbox, mac } = await goHighLevel();
    await ghlSends({ messageId: 'm1', phone: ALICE, message: 'Welcome!' });
    expect(bb.sent).toMatchObject([{ newChat: true, addresses: [ALICE], message: 'Welcome!' }]);
    const conv = (await conversationFor(inbox.id, ALICE))!;
    expect(conv.metadata).toEqual({});
    await ingestNewMessage(mac.id, bbMessage(ALICE, 'Thanks'));
    expect((await messagesIn(conv.id)).map((m) => m.body)).toEqual(['Welcome!', 'Thanks']);
    await ghlSends({ messageId: 'm2', phone: ALICE, message: 'Anytime' });
    expect(bb.sent[1]).toMatchObject({ chatGuid: `iMessage;-;${ALICE}`, message: 'Anytime' });
  });

  it('says so when the number has no iMessage', async () => {
    await goHighLevel();
    await ghlSends({ messageId: 'm1', phone: '+15551230404', message: 'Hello?' });
    expect(statuses()).toMatchObject([
      { id: 'm1', status: 'failed', error: expect.stringContaining('may not use iMessage') },
    ]);
  });

  it('adopts the chat when the Mac files it under another id first', async () => {
    const { inbox, mac } = await goHighLevel();
    // The Mac's announcement arrives before its answer to our request.
    const original = bb.sent.push.bind(bb.sent);
    const other = `any;-;${ALICE}`;
    const push = vi.spyOn(bb.sent, 'push').mockImplementationOnce((x) => original(x));
    answers = { ...answers };
    const { BlueBubblesClient } = await import('@comms/core');
    const create = vi
      .spyOn(BlueBubblesClient.prototype, 'createChat')
      .mockImplementationOnce(async (p) => {
        const echo = bbMessage(ALICE, p.message, { isFromMe: true, handle: null as never });
        echo.chats![0]!.guid = other;
        await ingestNewMessage(mac.id, echo);
        return { guid: other } as never;
      });
    await ghlSends({ messageId: 'm1', phone: ALICE, message: 'Welcome!' });
    const all = await getDb()
      .select()
      .from(conversations)
      .where(eq(conversations.inboxId, inbox.id));
    expect(all).toHaveLength(1);
    expect(all[0]!.providerChatGuid).toBe(other);
    expect(await messagesIn(all[0]!.id)).toHaveLength(1);
    create.mockRestore();
    push.mockRestore();
  });

  it('refuses numbers without a country code and people who said STOP', async () => {
    const { mac } = await goHighLevel();
    await ghlSends({ messageId: 'm1', phone: '5551230009', message: 'hi' });
    await ingestNewMessage(mac.id, bbMessage(ALICE, 'STOP'));
    await ghlSends({ messageId: 'm2', phone: ALICE, message: 'But wait' });
    expect(bb.sent).toHaveLength(0);
    expect(statuses().map((s) => s.error)).toEqual([
      expect.stringContaining('country code'),
      expect.stringContaining('STOP'),
    ]);
  });

  it('sends links to files when there is nowhere to keep them', async () => {
    const { mac, inbox } = await goHighLevel();
    await ingestNewMessage(mac.id, bbMessage(ALICE, 'show me'));
    await ghlSends({
      messageId: 'm1',
      phone: ALICE,
      message: 'Here',
      attachments: ['https://files.example.com/fern.png'],
    });
    const conv = (await conversationFor(inbox.id, ALICE))!;
    const last = (await messagesIn(conv.id)).at(-1)!;
    // The test instance has no storage: the link goes out instead.
    expect(last.body).toBe('Here\nhttps://files.example.com/fern.png');
  });

  it('sends and copies files as files when Comms has storage', async () => {
    const { mac, inbox } = await goHighLevel();
    const dir = await mkdtemp(join(tmpdir(), 'comms-connect-'));
    vi.stubEnv('STORAGE_DIR', dir);
    _resetConfigCache();
    try {
      const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
      const plain = globalThis.fetch;
      vi.stubGlobal('fetch', async (u: string | URL, init?: RequestInit) =>
        String(u).startsWith('https://files.example.com/')
          ? new Response(png, { headers: { 'content-type': 'image/png' } })
          : plain(u, init),
      );
      await ghlSends({
        messageId: 'm1',
        phone: ALICE,
        message: 'Here',
        attachments: ['https://files.example.com/a.png', 'https://files.example.com/b.png'],
      });
      vi.stubGlobal('fetch', plain);
      // Someone new: the text opens the chat, then each file is its own bubble.
      expect(bb.sent.map((s) => s.message ?? s.fileName)).toEqual(['Here', 'a.png', 'b.png']);

      const conv = (await conversationFor(inbox.id, ALICE))!;
      const [m] = await getDb()
        .insert(messages)
        .values({
          conversationId: conv.id,
          direction: 'inbound',
          authorType: 'contact',
          status: 'delivered',
          sentAt: new Date(),
        })
        .returning();
      await putObject('attachments/x.png', png, 'image/png');
      await getDb().insert(attachments).values({
        messageId: m!.id,
        fileName: 'fern.png',
        mimeType: 'image/png',
        storageKey: 'attachments/x.png',
        status: 'stored',
      });
      answers['POST /conversations/messages/upload'] = () => ({
        body: { uploadedFiles: { 'fern.png': 'https://ghl.example.com/fern.png' } },
      });
      await integrationsQueue().add('x', { type: 'connectMessage', messageId: m!.id });
      await drain();
      const file = called('POST /conversations/messages/upload')[0]!.body.get('fileAttachment');
      expect([file.name, file.size]).toEqual(['fern.png', png.length]);
      expect(called('POST /conversations/messages/inbound').at(-1)!.body.attachments).toEqual([
        'https://ghl.example.com/fern.png',
      ]);
    } finally {
      vi.unstubAllEnvs();
      _resetConfigCache();
      await rm(dir, { recursive: true });
    }
  });

  it('retries a hiccup, then records a refusal where an admin can see it', async () => {
    const { mac, conn } = await goHighLevel();
    let tries = 0;
    const ok = answers['POST /conversations/messages/inbound']!;
    answers['POST /conversations/messages/inbound'] = (c) =>
      ++tries < 3 ? { status: 503, body: {} } : ok(c);
    await ingestNewMessage(mac.id, bbMessage(ALICE, 'one'));
    await drain();
    expect(tries).toBe(3);
    expect((await getConnection(conn.id))!.lastError).toBeNull();
    answers['POST /conversations/messages/inbound'] = () => ({
      status: 422,
      body: { message: 'Contact is archived' },
    });
    await ingestNewMessage(mac.id, bbMessage(ALICE, 'two'));
    await drain();
    expect((await getConnection(conn.id))!.lastError).toContain('Contact is archived');
  });

  it('renews the sign-in once for many callers, and notices when it is gone', async () => {
    const { conn } = await goHighLevel();
    const stale = async () => {
      await getDb()
        .update(connectConnections)
        .set({ tokenExpiresAt: new Date() })
        .where(eq(connectConnections.id, conn.id));
      return (await getConnection(conn.id))!;
    };
    calls = [];
    answers['POST /oauth/token'] = () => ({
      body: { access_token: 'ghl-2', refresh_token: 'r2', expires_in: 86400, locationId: 'loc1' },
    });
    const row = await stale();
    expect(await Promise.all([1, 2, 3].map(() => accessToken(row)))).toEqual(
      Array(3).fill('ghl-2'),
    );
    expect(called('POST /oauth/token')).toHaveLength(1);
    expect(called('POST /oauth/token')[0]!.body.refresh_token).toBe('r1');

    answers['POST /oauth/token'] = () => ({ status: 400, body: { error: 'invalid_grant' } });
    await expect(accessToken(await stale())).rejects.toThrow('Connect it again');
    expect(await getConnection(conn.id)).toMatchObject({
      status: 'disconnected',
      credentialsEncrypted: null,
    });
  });
});

describe('limits on texting strangers', () => {
  const person = (i: number) => `+1555200${String(i).padStart(4, '0')}`;

  it('stops after a few unanswered texts, until they answer', async () => {
    const { mac } = await goHighLevel({ maxUnanswered: 2 });
    for (const i of [1, 2, 3])
      await ghlSends({ messageId: `m${i}`, phone: ALICE, message: `ping ${i}` });
    expect(bb.sent.map((s) => s.message)).toEqual(['ping 1', 'ping 2']);
    expect(statuses()).toMatchObject([{ id: 'm3', error: expect.stringContaining('2 texts') }]);
    await ingestNewMessage(mac.id, bbMessage(ALICE, 'yes?'));
    await ghlSends({ messageId: 'm4', phone: ALICE, message: 'pong' });
    expect(bb.sent).toHaveLength(3);
  });

  it('caps new people per day, but not replies', async () => {
    const { mac } = await goHighLevel({ newContactsPerDay: 2 });
    for (const i of [1, 2, 3])
      await ghlSends({ messageId: `m${i}`, contactId: `c${i}`, phone: person(i), message: 'hi' });
    expect(bb.sent).toHaveLength(2);
    expect(statuses()).toMatchObject([{ id: 'm3', error: expect.stringContaining('limit of 2') }]);
    await ingestNewMessage(mac.id, bbMessage(ALICE, 'hello'));
    await ghlSends({ messageId: 'm4', phone: ALICE, message: 'hi Alice' });
    expect(bb.sent).toHaveLength(3);
  });

  it('pauses first texts when hardly anyone answers', async () => {
    const { inbox, conn } = await goHighLevel({ minReplyRate: 15, newContactsPerDay: 100 });
    const threeDaysAgo = new Date(Date.now() - 3 * 86400_000);
    const seed = async (i: number, answered: boolean, optedOut = false) => {
      const db = getDb();
      const [c] = await db
        .insert(contacts)
        .values({ displayName: `p${i}`, optedOutAt: optedOut ? new Date() : null })
        .returning();
      const [conv] = await db
        .insert(conversations)
        .values({
          inboxId: inbox.id,
          contactId: c!.id,
          providerChatGuid: `iMessage;-;${person(i)}`,
          lastInboundAt: answered ? new Date() : null,
        })
        .returning();
      await db.insert(connectMessages).values({
        connectionId: conn.id,
        conversationId: conv!.id,
        direction: 'in',
        externalId: `old-${i}`,
        opener: true,
        createdAt: threeDaysAgo,
      });
    };
    for (let i = 0; i < 19; i++) await seed(i, false);
    await ghlSends({ messageId: 'm1', contactId: 'x1', phone: person(101), message: 'hi' });
    expect(bb.sent).toHaveLength(1); // too few to judge
    // Two answers out of 21, and one of them was STOP: 4%.
    await seed(19, true);
    await seed(20, true, true);
    await ghlSends({ messageId: 'm2', contactId: 'x2', phone: person(102), message: 'hi' });
    expect(bb.sent).toHaveLength(1);
    expect(statuses().at(-1)!.error).toContain('only 4%');
    await updateConnection(conn.id, { limits: { minReplyRate: 0 } });
    await ghlSends({ messageId: 'm3', contactId: 'x3', phone: person(103), message: 'hi' });
    expect(bb.sent).toHaveLength(2);
  });
});

describe('HubSpot', () => {
  it('signs the HubSpot app in without a key, and out again', async () => {
    await makeInbox();
    const conn = await signIn('hubspot');
    const app = async () =>
      (await getDb().query.pluginInstallations.findFirst({
        where: eq(pluginInstallations.pluginId, 'hubspot'),
      }))!;
    expect(await app()).toMatchObject({ enabled: true });
    expect((await getLoaded((await app()).id))!.ctx.settings.accessToken).toBe('hs-1');
    await removeConnection(conn.id);
    expect(await app()).toMatchObject({ enabled: false });
    expect((await getLoaded((await app()).id))!.ctx.settings.accessToken).toBe('');
  });

  it('works as a channel in HubSpot’s inbox', async () => {
    const { inbox, connection: mac } = await makeInbox({
      serverUrl: bb.url,
      password: bb.password,
    });
    const conn = await signIn('hubspot');
    expect(await updateConnection(conn.id, { enabled: true })).toMatchObject({ ok: false });
    const channels = '/conversations/custom-channels/2026-09/77';
    answers[`POST ${channels}/channel-accounts`] = () => ({ body: { id: 900 } });
    answers[`POST ${channels}/messages`] = () => ({ body: { id: `hs-${++n}` } });
    expect(await createHubSpotChannel(conn.id, '5', '+15550001111')).toEqual({ ok: true });
    expect(await updateConnection(conn.id, { enabled: true })).toEqual({ ok: true });

    await ingestNewMessage(mac.id, bbMessage(ALICE, 'hi from my phone'));
    await drain();
    const conv = (await conversationFor(inbox.id, ALICE))!;
    expect(called(`POST ${channels}/messages`)[0]!.body).toMatchObject({
      text: 'hi from my phone',
      messageDirection: 'INCOMING',
      channelAccountId: '900',
      integrationThreadId: conv.id,
      senders: [{ deliveryIdentifier: { type: 'HS_PHONE_NUMBER', value: ALICE } }],
      recipients: [{ deliveryIdentifier: { type: 'HS_PHONE_NUMBER', value: '+15550001111' } }],
    });

    const reply = (channelAccountId: string, id: string) =>
      integrationsQueue().add('x', {
        type: 'connectEvent',
        event: {
          type: 'webhook',
          provider: 'hubspot',
          accountId: '42',
          body: {
            type: 'OUTGOING_CHANNEL_MESSAGE_CREATED',
            portalId: 42,
            channelIntegrationThreadIds: [conv.id],
            message: { id, channelAccountId, text: 'hi from HubSpot', recipients: [] },
          },
        },
      });
    await reply('901', 'other'); // another Comms on the same portal
    await reply('900', 'hs-1'); // our own copy, coming back
    await reply('900', 'hs-out');
    await drain();
    expect(bb.sent).toMatchObject([{ message: 'hi from HubSpot' }]);
    expect(called(`PATCH ${channels}/messages/hs-out`)[0]!.body).toEqual({ statusType: 'SENT' });
  });
});

describe('with your own developer app, and no relay', () => {
  const BASE = 'https://comms.test';
  const publicKey = vendorKeys.publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  const admin = async () =>
    (
      await getDb()
        .insert(users)
        .values({ email: `admin-${Math.random()}@example.com` })
        .returning()
    )[0]!.id;

  /** Approve in the browser and come back. */
  async function direct(provider: 'gohighlevel' | 'hubspot', userId: string) {
    const url = new URL(await startSignIn(provider, BASE, userId));
    expect(url.searchParams.get('redirect_uri')).toBe(`${BASE}/api/connect/callback`);
    const state = url.searchParams.get('state');
    return { state, finish: (u = userId) => finishSignIn({ state, code: 'c', userId: u }) };
  }
  const hl = (body: Record<string, unknown>, by = vendorKeys.privateKey) => {
    const raw = JSON.stringify({ locationId: 'loc1', contactId: 'ghl-alice', ...body });
    return receiveGoHighLevel(raw, sign(null, Buffer.from(raw), by).toString('base64'), [
      publicKey,
    ]);
  };
  const row = async (provider: 'gohighlevel' | 'hubspot') =>
    (await getDb().query.connectConnections.findFirst({
      where: eq(connectConnections.provider, provider),
    }))!;

  it('carries GoHighLevel texts both ways, and renews its own sign-in', async () => {
    const { connection: mac } = await makeInbox({ serverUrl: bb.url, password: bb.password });
    const me = await admin();
    await expect(startSignIn('gohighlevel', BASE, me)).rejects.toThrow('Add your GoHighLevel app');
    expect(await saveOwnApp('gohighlevel', { clientId: 'app1-x', clientSecret: '' })).toMatchObject(
      { ok: false },
    );
    await saveOwnApp('gohighlevel', { clientId: 'app1-x', clientSecret: 'shh' });
    await expect(startSignIn('gohighlevel', 'http://192.168.1.5:3000', me)).rejects.toThrow(
      'https',
    );

    const { finish } = await direct('gohighlevel', me);
    expect(await finish(await admin())).toBe('failed'); // a link someone else started
    expect(await finish()).toBe('ok');
    expect(await finish()).toBe('failed'); // once
    expect(called('POST /oauth/token')).toHaveLength(1);
    expect(called('POST /oauth/token')[0]!.body).toMatchObject({
      client_id: 'app1-x',
      client_secret: 'shh',
      code: 'c',
      redirect_uri: `${BASE}/api/connect/callback`,
    });
    const conn = await row('gohighlevel');
    expect(conn).toMatchObject({ label: 'Fern & Co.', enabled: false, settings: { via: 'app' } });
    await updateConnection(conn.id, { enabled: true });

    await ingestNewMessage(mac.id, bbMessage(ALICE, 'Do you have ferns?'));
    await drain();
    expect(called('POST /conversations/messages/inbound')).toHaveLength(1);
    const sms = { type: 'SMS', messageId: 'm1', phone: ALICE, message: 'We do!' };
    expect(await hl(sms, generateKeyPairSync('ed25519').privateKey)).toBe(false);
    expect(await hl({ ...sms, locationId: 'someone-else' })).toBe(true);
    expect(await hl({ ...sms, appId: 'another-app' })).toBe(true);
    await drain();
    expect(bb.sent).toHaveLength(0);
    expect(await hl(sms)).toBe(true);
    expect(await hl(sms)).toBe(true); // redelivered
    await drain();
    expect(bb.sent).toMatchObject([{ message: 'We do!' }]);

    answers['POST /oauth/token'] = () => ({
      body: { access_token: 'ghl-2', refresh_token: 'r2', expires_in: 86400 },
    });
    expect(await accessToken((await getConnection(conn.id))!, true)).toBe('ghl-2');
    expect(called('POST /oauth/token').at(-1)!.body).toMatchObject({
      grant_type: 'refresh_token',
      refresh_token: 'r1',
      client_secret: 'shh',
    });
    expect(calls.some((c) => c.url.hostname === 'relay.test')).toBe(false);

    await hl({ type: 'UNINSTALL', appId: 'app1' });
    expect(await getConnection(conn.id)).toMatchObject({ status: 'disconnected' });
  });

  it('says why nothing was connected', async () => {
    await makeInbox();
    const me = await admin();
    await saveOwnApp('gohighlevel', { clientId: 'app1-x', clientSecret: 'shh' });
    const cancelled = await direct('gohighlevel', me);
    expect(await finishSignIn({ state: cancelled.state, code: null, userId: me })).toBe(
      'cancelled',
    );
    answers['POST /oauth/token'] = () => ({
      body: { access_token: 'a', refresh_token: 'r', expires_in: 1, companyId: 'agency' },
    });
    expect(await (await direct('gohighlevel', me)).finish()).toBe('subaccount');
    answers['POST /oauth/token'] = () => ({ status: 400, body: { error: 'invalid_grant' } });
    expect(await (await direct('gohighlevel', me)).finish()).toBe('failed');
    expect(await getDb().select().from(connectConnections)).toHaveLength(0);
  });

  it('works as a channel in HubSpot’s inbox, and follows this Comms to a new address', async () => {
    const { inbox, connection: mac } = await makeInbox({
      serverUrl: bb.url,
      password: bb.password,
    });
    const me = await admin();
    await saveOwnApp('hubspot', { clientId: 'hs', clientSecret: 'shh' });
    expect(await (await direct('hubspot', me)).finish()).toBe('ok');
    const conn = await row('hubspot');
    expect(await createHubSpotChannel(conn.id, '5', '+15550001111')).toMatchObject({ ok: false });

    const channels = '/conversations/custom-channels/2026-09';
    answers[`POST ${channels}/77/channel-accounts`] = () => ({ body: { id: 900 } });
    answers[`POST ${channels}/77/messages`] = () => ({ body: { id: `hs-${++n}` } });
    answers[`POST ${channels}`] = () => ({ body: { id: 77 } });
    const keys = { appId: '123', developerKey: 'dev-key' };
    expect(await setUpHubSpotChannel(keys, BASE)).toEqual({ ok: true });
    const registered = called(`POST ${channels}`)[0]!;
    expect(registered.url.searchParams.get('appId')).toBe('123');
    const hook = new URL(registered.body.webhookUrl);
    expect(hook.href).toMatch(/^https:\/\/comms\.test\/api\/connect\/hubspot\/[\w-]{20,}$/);
    const key = hook.pathname.split('/').pop()!;
    expect(JSON.stringify(await getDb().query.appSettings.findMany())).not.toMatch(
      new RegExp(`dev-key|shh|${key}`),
    );

    expect(await createHubSpotChannel(conn.id, '5', '+15550001111')).toEqual({ ok: true });
    await updateConnection(conn.id, { enabled: true });
    await ingestNewMessage(mac.id, bbMessage(ALICE, 'hi'));
    await drain();
    const conv = (await conversationFor(inbox.id, ALICE))!;
    const reply = JSON.stringify({
      type: 'OUTGOING_CHANNEL_MESSAGE_CREATED',
      portalId: 42,
      channelIntegrationThreadIds: [conv.id],
      message: { id: 'hs-out', channelAccountId: '900', text: 'from HubSpot', recipients: [] },
    });
    expect(await receiveHubSpot('guess', reply)).toBe(false);
    await drain();
    expect(bb.sent).toHaveLength(0);
    expect(await receiveHubSpot(key, reply)).toBe(true);
    await drain();
    expect(bb.sent).toMatchObject([{ message: 'from HubSpot' }]);

    expect(await setUpHubSpotChannel(keys, 'https://new.test')).toEqual({ ok: true });
    expect(called(`PATCH ${channels}/77`).at(-1)!.body.webhookUrl).toBe(
      `https://new.test/api/connect/hubspot/${key}`,
    );
  });

  it('keeps your app and a relay apart', async () => {
    await makeInbox();
    const viaRelay = await signIn('hubspot');
    const me = await admin();
    await saveOwnApp('gohighlevel', { clientId: 'app1-x', clientSecret: 'shh' });
    await (await direct('gohighlevel', me)).finish();
    const mine = await row('gohighlevel');
    await turnOffRelay();
    expect(await getConnection(viaRelay.id)).toMatchObject({ status: 'disconnected' });
    expect(await getConnection(mine.id)).toMatchObject({ status: 'connected' });
    await removeOwnApp('gohighlevel');
    expect(await getConnection(mine.id)).toMatchObject({ status: 'disconnected' });
  });
});

describe('Zendesk', () => {
  const base = '/sc/v2/apps/app1';
  async function zendesk(): Promise<{
    conn: ConnectConnection;
    mac: Awaited<ReturnType<typeof makeInbox>>['connection'];
  }> {
    const { connection: mac } = await makeInbox({ serverUrl: bb.url, password: bb.password });
    answers[`POST ${base}/users`] = () => ({ status: 409, body: {} });
    answers[`POST ${base}/conversations/zc1/messages`] = () => ({
      body: { messages: [{ id: `z-${++n}` }] },
    });
    answers[`POST ${base}/conversations`] = () => ({ body: { conversation: { id: 'zc1' } } });
    const row = await createZendesk(null);
    const keys = { keyId: 'k', keySecret: 's', webhookSecret: 'shh' };
    expect(
      await saveZendesk(row.id, { subdomain: 'https://fern.zendesk.com/', appId: 'app1', ...keys }),
    ).toEqual({ ok: true });
    expect(await updateConnection(row.id, { enabled: true })).toEqual({ ok: true });
    return { conn: (await getConnection(row.id))!, mac };
  }
  const agentWrites = (over: Record<string, unknown> = {}) =>
    JSON.stringify({
      events: [
        {
          type: 'conversation:message',
          payload: {
            conversation: { id: 'zc1' },
            message: {
              id: 'za1',
              author: { type: 'business' },
              source: { type: 'zd:agentWorkspace' },
              content: { type: 'text', text: 'Agent here' },
              ...over,
            },
          },
        },
      ],
    });

  it('opens one conversation per person and sends agents’ answers', async () => {
    const { conn, mac } = await zendesk();
    await ingestNewMessage(mac.id, bbMessage(ALICE, 'help'));
    await ingestNewMessage(mac.id, bbMessage(ALICE, 'please'));
    await drain();
    expect(calls.filter((c) => c.url.pathname === `${base}/conversations`)).toHaveLength(1);
    const posts = called(`POST ${base}/conversations/zc1/messages`);
    expect(posts.map((c) => c.body.content.text)).toEqual(['help', 'please']);
    expect(posts[0]!.auth).toBe(`Basic ${Buffer.from('k:s').toString('base64')}`);

    expect(await receiveZendesk(conn.id, 'wrong', agentWrites())).toBe(false);
    for (const body of [
      agentWrites(),
      agentWrites({ id: 'bot', source: { type: 'zd:answerBot' } }),
      agentWrites({ id: 'ours', metadata: { comms: 'true' } }),
    ])
      expect(await receiveZendesk(conn.id, 'shh', body)).toBe(true);
    await drain();
    expect(bb.sent.map((s) => s.message)).toEqual(['Agent here']);
    expect(await getDb().select().from(connectThreads)).toHaveLength(1);
  });

  it('goes through the relay when there is one, and keeps its keys when that is turned off', async () => {
    await enableRelay({ url: relayUrl });
    const { conn, mac } = await zendesk();
    await ingestNewMessage(mac.id, bbMessage(ALICE, 'help'));
    await drain();
    const hook = new URL((conn.settings as { hookUrl: string }).hookUrl).pathname;
    const post = (key: string, id: string) =>
      realFetch(`${relayUrl}${hook}`, {
        method: 'POST',
        body: agentWrites({ id }),
        headers: { 'x-api-key': key },
      });
    await post('wrong', 'a');
    await post('shh', 'b');
    await collectOnce((await getRelay())!, 0);
    await drain();
    expect(bb.sent).toHaveLength(1);

    await turnOffRelay();
    expect(await getRelay()).toBeNull();
    const after = (await getConnection(conn.id))!;
    expect(after).toMatchObject({ status: 'connected', settings: { subdomain: 'fern' } });
    expect(after.settings).not.toHaveProperty('hookUrl');
    expect(after.credentialsEncrypted).toBe(conn.credentialsEncrypted);
  });

  it('tells the agent when a text could not be sent', async () => {
    const { conn, mac } = await zendesk();
    await ingestNewMessage(mac.id, bbMessage(ALICE, 'STOP'));
    await drain();
    await receiveZendesk(conn.id, 'shh', agentWrites());
    await drain();
    expect(called(`POST ${base}/conversations/zc1/messages`).at(-1)!.body.content.text).toContain(
      'Not delivered: Not sent: this person replied STOP',
    );
  });
});

it('queues nothing when no account is connected', async () => {
  const { connection: mac } = await makeInbox();
  await refreshConnectFlag();
  await ingestNewMessage(mac.id, bbMessage(ALICE, 'hi'));
  expect(await integrationsQueue().getJobs(['waiting', 'delayed'])).toEqual([]);
});
