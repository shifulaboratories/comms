import { describe, it, expect, beforeEach, afterAll, afterEach, vi } from 'vitest';
import { createSign, generateKeyPairSync } from 'node:crypto';
import {
  getDb,
  closeDb,
  eq,
  users,
  inboxes,
  channelConnections,
  chatPeople,
  chatThreads,
  contacts,
  contactIdentities,
  conversations,
  drafts,
  messages,
  pluginInstallations,
} from '@comms/db';
import { getRedis, integrationsQueue, outboundQueue } from '@comms/core';
import {
  _resetTeamsCaches,
  installPlugin,
  linkChatPerson,
  processIntegrationJob,
  signSlackRequest,
} from '@comms/plugins';
import { resetDatabase } from '../../../../packages/db/test/support/reset.js';
import { POST as slackRoute } from '../../src/app/api/integrations/slack/events/route';
import { POST as teamsRoute } from '../../src/app/api/integrations/teams/messages/route';

/**
 * Slack and Teams, both ways, against stand-ins for their APIs: a customer's
 * text becomes a thread, a reply in it becomes a queued message, and buttons
 * change the conversation.
 */
vi.mock('@/auth', () => ({ auth: async () => null }));
vi.mock('next/cache', () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

const db = getDb();
const CHANNEL = 'C0SUPPORT1';
const TEAMS_CHANNEL = '19:chan@thread.tacv2';
const TENANT = '11111111-1111-1111-1111-111111111111';
const APP_ID = '22222222-2222-2222-2222-222222222222';
const SERVICE = 'https://smba.trafficmanager.net/amer/';

interface Call {
  method: string;
  body: Record<string, unknown>;
}
let calls: Call[] = [];
let slackUsers: Record<string, Record<string, unknown>> = {};
let teamsMembers: Record<string, Record<string, unknown>> = {};
let slackError: string | null = null;
let n = 0;
const called = (method: string) => calls.filter((c) => c.method === method).map((c) => c.body);

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });

const fakeFetch: typeof fetch = async (input, init) => {
  const url = new URL(String(input));
  if (url.hostname === 'slack.com') {
    const method = url.pathname.replace('/api/', '');
    const body = Object.fromEntries(new URLSearchParams(String(init?.body)));
    calls.push({ method, body });
    if (method === 'chat.postMessage' && slackError) {
      return Response.json({ ok: false, error: slackError });
    }
    const answers: Record<string, object> = {
      'auth.test': { team_id: 'T1', team: 'Shop', user: 'comms' },
      'conversations.list': { channels: [{ id: CHANNEL, name: 'customers' }] },
      'users.info': { user: { id: body.user, ...slackUsers[body.user!] } },
      'chat.postMessage': { ts: `1700000000.${String(++n).padStart(6, '0')}`, channel: CHANNEL },
    };
    return Response.json({ ok: true, ...answers[method] });
  }
  if (url.hostname === 'login.microsoftonline.com') {
    expect(url.pathname).toBe(`/${TENANT}/oauth2/v2.0/token`);
    return Response.json({ access_token: 'bot-token', expires_in: 3600 });
  }
  if (url.hostname === 'login.botframework.com') {
    return Response.json({
      keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1', endorsements: ['msteams'] }],
    });
  }
  if (url.hostname === 'smba.trafficmanager.net') {
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer bot-token');
    const path = decodeURIComponent(url.pathname).replace(/^.*\/v3\/conversations/, '');
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    calls.push({ method: `${init?.method} ${path}`, body });
    const member = path.match(/\/members\/(.+)$/)?.[1];
    if (member) return Response.json({ id: member, ...teamsMembers[member] });
    if (init?.method === 'POST' && !path) {
      const id = String(1700000000000 + ++n);
      return Response.json({ id: `${TEAMS_CHANNEL};messageid=${id}`, activityId: id });
    }
    return Response.json({ id: String(++n) });
  }
  throw new Error(`unexpected request to ${url}`);
};

let agent: typeof users.$inferSelect;
let conv: typeof conversations.$inferSelect;
let inboxId: string;

beforeEach(async () => {
  await resetDatabase(db);
  await getRedis().flushdb();
  _resetTeamsCaches();
  calls = [];
  slackError = null;
  slackUsers = {
    U1: { team_id: 'T1', profile: { display_name: 'sam', email: 'Sam@shop.test' } },
  };
  teamsMembers = {
    '29:sam': {
      name: 'Sam',
      email: 'sam@shop.test',
      userPrincipalName: 'sam@shop.test',
      tenantId: TENANT,
    },
  };
  vi.stubGlobal('fetch', fakeFetch);

  [agent] = (await db
    .insert(users)
    .values({ email: 'sam@shop.test', name: 'Sam' })
    .returning()) as [typeof agent];
  const [inbox] = await db.insert(inboxes).values({ name: 'Support' }).returning();
  inboxId = inbox!.id;
  await db.insert(channelConnections).values({
    inboxId,
    serverUrl: 'http://127.0.0.1:1',
    credentialsEncrypted: 'x',
    webhookSecret: 'x',
    status: 'connected',
  });
  conv = await conversation('Ada', '+15551230001');
});
afterEach(() => vi.unstubAllGlobals());
afterAll(async () => {
  await integrationsQueue().close();
  await outboundQueue().close();
  await closeDb();
  getRedis().disconnect();
});

async function conversation(name: string, phone: string) {
  const [contact] = await db.insert(contacts).values({ displayName: name }).returning();
  await db
    .insert(contactIdentities)
    .values({ contactId: contact!.id, kind: 'phone', value: phone });
  const [c] = await db
    .insert(conversations)
    .values({ inboxId, contactId: contact!.id, providerChatGuid: `iMessage;-;${phone}` })
    .returning();
  return c!;
}

/** What the worker does with one realtime event, run to the end. */
async function realtime(event: object) {
  await run({ type: 'realtime', event, at: Date.now() });
  await drain();
}
async function run(data: object) {
  return processIntegrationJob({ data: data as never, attemptsMade: 0, opts: {} });
}
/** Run what is queued now; leaves delayed jobs alone unless asked. */
async function drain(opts: { delayed?: boolean } = {}) {
  for (let i = 0; i < 20; i++) {
    const jobs = await integrationsQueue().getJobs(
      opts.delayed ? ['waiting', 'delayed'] : ['waiting'],
      0,
      -1,
      true,
    );
    if (!jobs.length) return;
    for (const job of jobs) {
      await job.remove();
      await run(job.data);
    }
  }
  throw new Error('the queue never emptied');
}

async function customerSays(body: string, extra: Partial<typeof messages.$inferInsert> = {}) {
  const [m] = await db
    .insert(messages)
    .values({
      conversationId: conv.id,
      direction: 'inbound',
      authorType: 'contact',
      body,
      status: 'delivered',
      sentAt: new Date(),
      ...extra,
    })
    .returning();
  const event = { type: 'message.created', conversationId: conv.id, inboxId, messageId: m!.id };
  await realtime(event);
  return event;
}

const threads = () =>
  db.query.chatThreads.findMany({ where: eq(chatThreads.conversationId, conv.id) });
const inThread = () =>
  db.query.messages.findMany({
    where: eq(messages.conversationId, conv.id),
    orderBy: (m, { asc }) => [asc(m.createdAt)],
  });
const reload = async () =>
  (await db.query.conversations.findFirst({ where: eq(conversations.id, conv.id) }))!;

describe('Slack', () => {
  const settings = { botToken: 'xoxb-1', signingSecret: 'shh', channel: '#customers' };
  async function install(extra: Record<string, unknown> = {}) {
    const r = await installPlugin(
      { pluginId: 'slack', settings: { ...settings, ...extra } },
      agent.id,
    );
    if (!r.ok) throw new Error(r.error);
    return r.installation;
  }
  function post(body: object, opts: { form?: boolean; secret?: string } = {}) {
    const json = JSON.stringify(body);
    const raw = opts.form ? new URLSearchParams({ payload: json }).toString() : json;
    const ts = String(Math.floor(Date.now() / 1000));
    return slackRoute(
      new Request('http://comms.test/api/integrations/slack/events', {
        method: 'POST',
        headers: {
          'content-type': opts.form ? 'application/x-www-form-urlencoded' : 'application/json',
          'x-slack-request-timestamp': ts,
          'x-slack-signature': signSlackRequest(opts.secret ?? 'shh', ts, raw),
        },
        body: raw,
      }),
    );
  }
  let replies = 0;
  const reply = (text: string, extra: Record<string, unknown> = {}) => ({
    type: 'event_callback',
    event: {
      type: 'message',
      channel: CHANNEL,
      user: 'U1',
      text,
      ts: `1800000000.${String(++replies).padStart(6, '0')}`,
      thread_ts: '',
      ...extra,
    },
  });
  async function threadTs() {
    return (await threads()).at(-1)!.threadId;
  }
  const press = async (action: string, value?: string) =>
    post(
      {
        type: 'block_actions',
        user: { id: 'U1' },
        container: { channel_id: CHANNEL, message_ts: await threadTs() },
        actions: [
          {
            action_id: `comms_${action}`,
            action_ts: String(++replies),
            ...(value ? { selected_option: { value } } : {}),
          },
        ],
      },
      { form: true },
    );

  it('opens one thread per conversation and mirrors later messages into it', async () => {
    await install();
    const first = await customerSays('Is my order ready?');
    await realtime(first); // a redelivered event
    await customerSays('It is #55');

    const [root, second, ...rest] = called('chat.postMessage');
    expect(rest).toEqual([]);
    expect(root).toMatchObject({ channel: CHANNEL });
    expect(root!.blocks).toContain('Is my order ready?');
    expect(root!.blocks).toContain('+15551230001');
    expect(second).toMatchObject({
      thread_ts: await threadTs(),
      text: 'It is #55',
      username: 'Ada',
      mrkdwn: 'false',
    });
  });

  it('skips old history and automated senders', async () => {
    await install();
    await customerSays('from last month', { sentAt: new Date(Date.now() - 30 * 86400_000) });
    await db.update(conversations).set({ kind: 'otp' }).where(eq(conversations.id, conv.id));
    await customerSays('Your code is 123456');
    expect(called('chat.postMessage')).toEqual([]);
  });

  it('sends a thread reply to the customer as the matching teammate, once', async () => {
    await install();
    await customerSays('Is my order ready?');
    const body = reply('Yes, *come by* &amp; collect', { thread_ts: await threadTs() });
    expect((await post(body)).status).toBe(200);
    expect((await post(body)).status).toBe(200); // Slack retried

    const sent = (await inThread()).filter((m) => m.direction === 'outbound');
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ body: 'Yes, *come by* & collect', authorUserId: agent.id });
    expect(await outboundQueue().getJob(sent[0]!.id)).toBeTruthy();

    // Still inside the undo window: nothing to report yet.
    calls = [];
    await drain();
    expect(calls).toEqual([]);
    // Once it has left, the reply gets a tick and is not repeated in the thread.
    await db.update(messages).set({ status: 'sent' }).where(eq(messages.id, sent[0]!.id));
    await drain({ delayed: true });
    expect(called('reactions.add')).toEqual([
      { channel: CHANNEL, timestamp: body.event.ts, name: 'white_check_mark' },
    ]);
    expect(called('chat.postMessage')).toEqual([]);
  });

  it('says so in the thread when a reply could not be delivered', async () => {
    await install();
    await customerSays('Hi');
    await post(reply('Hello', { thread_ts: await threadTs() }));
    const sent = (await inThread()).at(-1)!;
    await db
      .update(messages)
      .set({ status: 'failed', error: 'Not on iMessage.' })
      .where(eq(messages.id, sent.id));
    calls = [];
    await drain({ delayed: true });
    expect(called('chat.postMessage')[0]!.text).toMatch(/Not delivered: “Hello”\nNot on iMessage/);
  });

  it('mirrors a reply sent from Comms only after it left, and never a cancelled one', async () => {
    await install();
    await customerSays('Hi');
    calls = [];
    const outbound = async (body: string) => {
      const [m] = await db
        .insert(messages)
        .values({
          conversationId: conv.id,
          direction: 'outbound',
          authorType: 'agent',
          authorUserId: agent.id,
          body,
          status: 'queued',
        })
        .returning();
      await realtime({
        type: 'message.created',
        conversationId: conv.id,
        inboxId,
        messageId: m!.id,
      });
      return m!.id;
    };
    const kept = await outbound('On its way');
    const undone = await outbound('Oops');
    expect(called('chat.postMessage')).toEqual([]);
    await db.delete(messages).where(eq(messages.id, undone));
    await db.update(messages).set({ status: 'delivered' }).where(eq(messages.id, kept));
    await drain({ delayed: true });
    expect(called('chat.postMessage')).toMatchObject([
      { text: 'On its way', username: 'Sam (Comms)', thread_ts: await threadTs() },
    ]);
  });

  it('shows a line another app added, such as a booking, without passing it off as a reply', async () => {
    await install();
    await customerSays('Hi');
    calls = [];
    const [m] = await db
      .insert(messages)
      .values({
        conversationId: conv.id,
        direction: 'outbound',
        authorType: 'system',
        body: 'Booked: Intro call',
        status: 'sent',
        metadata: { app: 'calendly' },
      })
      .returning();
    await realtime({ type: 'message.created', conversationId: conv.id, inboxId, messageId: m!.id });
    const [line] = called('chat.postMessage');
    expect(line).toMatchObject({ text: 'Booked: Intro call', thread_ts: await threadTs() });
    expect(line!.username).toBeUndefined();
  });

  it('does not open a thread for outbound messages, such as a campaign', async () => {
    await install();
    const [m] = await db
      .insert(messages)
      .values({
        conversationId: conv.id,
        direction: 'outbound',
        authorType: 'agent',
        body: 'Sale!',
        status: 'sent',
      })
      .returning();
    await realtime({ type: 'message.created', conversationId: conv.id, inboxId, messageId: m!.id });
    expect(called('chat.postMessage')).toEqual([]);
  });

  it('keeps asides in Slack and saves notes as notes', async () => {
    await install();
    await customerSays('Hi');
    const thread_ts = await threadTs();
    await post(reply('// is this the same Ada?', { thread_ts }));
    await post(reply('note: VIP', { thread_ts }));
    await post(reply('an edit', { thread_ts, subtype: 'message_changed' }));
    await post(reply('our own post', { thread_ts, bot_id: 'B1' }));
    await post(reply('not in a thread', { thread_ts: undefined }));
    await post(reply('another thread', { thread_ts: '1.1' }));
    const out = (await inThread()).filter((m) => m.direction === 'outbound');
    expect(out.map((m) => [m.body, m.isPrivateNote])).toEqual([['VIP', true]]);
  });

  it('only drafts when the app is set to drafts', async () => {
    await install({ replyMode: 'draft' });
    await db
      .update(inboxes)
      .set({ settings: { csatEnabled: true } })
      .where(eq(inboxes.id, inboxId));
    await customerSays('Hi');
    const thread_ts = await threadTs();
    await post(reply('First', { thread_ts }));
    await post(reply('Second', { thread_ts }));
    const [draft] = await db.select().from(drafts);
    expect(draft).toMatchObject({ body: 'First\nSecond', userId: agent.id });
    expect(draft!.sharedAt).toBeInstanceOf(Date);
    // Closing must not text the customer the satisfaction survey either.
    await press('close');
    expect((await reload()).status).toBe('closed');
    const queued = (await inThread()).filter((m) => m.status === 'queued');
    expect(queued).toEqual([]);
  });

  it('respects STOP', async () => {
    await install();
    await customerSays('STOP');
    await db.update(contacts).set({ optedOutAt: new Date() });
    await post(reply('Please come back', { thread_ts: await threadTs() }));
    expect((await inThread()).filter((m) => m.direction === 'outbound')).toEqual([]);
    expect(called('chat.postEphemeral')[0]!.text).toMatch(/opted out/);
  });

  it('refuses people it cannot match, until an admin links them', async () => {
    const installation = await install();
    await customerSays('Hi');
    const thread_ts = await threadTs();
    // Another organisation's admin can type any email they like.
    slackUsers.U2 = { team_id: 'T2', profile: { real_name: 'Eve', email: 'sam@shop.test' } };
    slackUsers.U3 = {
      team_id: 'T1',
      is_restricted: true,
      profile: { real_name: 'Guest', email: 'sam@shop.test' },
    };
    await post(reply('hi', { thread_ts, user: 'U2' }));
    await post(reply('hi', { thread_ts, user: 'U3' }));
    expect((await inThread()).filter((m) => m.direction === 'outbound')).toEqual([]);
    expect(called('chat.postEphemeral')).toHaveLength(2);
    expect(called('chat.postEphemeral')[0]).toMatchObject({ user: 'U2' });

    const person = await db.query.chatPeople.findFirst({ where: eq(chatPeople.externalId, 'U3') });
    await linkChatPerson(person!.id, agent.id);
    await post(reply('now it works', { thread_ts, user: 'U3' }));
    expect((await inThread()).at(-1)).toMatchObject({ body: 'now it works' });

    // Unlinking by hand sticks, even for a matching email.
    await post(reply('ok', { thread_ts }));
    const sam = await db.query.chatPeople.findFirst({ where: eq(chatPeople.externalId, 'U1') });
    expect(sam).toMatchObject({ linkedBy: 'email', userId: agent.id });
    await linkChatPerson(sam!.id, null);
    await post(reply('should not go', { thread_ts }));
    expect((await inThread()).at(-1)).toMatchObject({ body: 'ok' });
    expect(installation.pluginId).toBe('slack');
  });

  it('refuses a teammate whose account was disabled', async () => {
    await install();
    await customerSays('Hi');
    const thread_ts = await threadTs();
    await post(reply('one', { thread_ts }));
    await db.update(users).set({ status: 'disabled' });
    await post(reply('two', { thread_ts }));
    expect((await inThread()).filter((m) => m.direction === 'outbound')).toHaveLength(1);
  });

  it('assigns, snoozes, closes and reopens from the card', async () => {
    await install();
    await customerSays('Hi');
    await press('assign');
    expect((await reload()).assigneeId).toBe(agent.id);
    await press('snooze', '240');
    const snoozed = await reload();
    expect(snoozed.status).toBe('snoozed');
    expect(snoozed.snoozedUntil!.getTime() - Date.now()).toBeGreaterThan(239 * 60_000);
    await press('close');
    expect(await reload()).toMatchObject({ status: 'closed', snoozedUntil: null });
    await drain();
    const card = called('chat.update').at(-1)!;
    expect(card).toMatchObject({ ts: await threadTs() });
    expect(card.blocks).toContain('Closed · Assigned to Sam');
    expect(card.blocks).toContain('comms_reopen');
    await press('reopen');
    expect((await reload()).status).toBe('open');
  });

  it('starts a new thread when a closed conversation comes back; the old one still works', async () => {
    await install();
    await customerSays('Hi');
    const old = await threadTs();
    await press('close');
    await drain();
    await customerSays('One more thing');
    expect(await threads()).toHaveLength(2);
    await post(reply('Sure', { thread_ts: old }));
    expect((await inThread()).at(-1)).toMatchObject({ body: 'Sure' });
  });

  it('shows a setup problem on the app and recovers', async () => {
    const { id } = await install();
    slackError = 'channel_not_found';
    await customerSays('Hi');
    const app = () =>
      db.query.pluginInstallations.findFirst({ where: eq(pluginInstallations.id, id) });
    expect((await app())!.lastError).toMatch(/invite @Comms/);
    slackError = null;
    await customerSays('Hello?');
    expect((await app())!.lastError).toBeNull();
    expect(await threads()).toHaveLength(1);
  });

  it('answers the address check and refuses unsigned requests', async () => {
    const challenge = await post({ type: 'url_verification', challenge: 'abc' });
    expect(await challenge.json()).toEqual({ challenge: 'abc' });
    expect((await post(reply('hi'))).status).toBe(401); // not installed
    await install();
    expect((await post(reply('hi'), { secret: 'wrong' })).status).toBe(401);
  });
});

describe('Microsoft Teams', () => {
  const settings = {
    appId: APP_ID,
    tenantId: TENANT,
    appSecret: 'secret',
    channel: `https://teams.microsoft.com/l/channel/${encodeURIComponent(TEAMS_CHANNEL)}/Customers?tenantId=${TENANT}`,
  };
  beforeEach(async () => {
    const r = await installPlugin({ pluginId: 'teams', settings }, agent.id);
    if (!r.ok) throw new Error(r.error);
  });

  function bearer() {
    const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const body = `${enc({ alg: 'RS256', kid: 'k1' })}.${enc({
      iss: 'https://api.botframework.com',
      aud: APP_ID,
      exp: Date.now() / 1000 + 600,
      serviceurl: SERVICE,
    })}`;
    return `Bearer ${body}.${createSign('RSA-SHA256').update(body).sign(privateKey, 'base64url')}`;
  }
  let ids = 1900000000000;
  async function send(extra: object, auth = bearer()) {
    const thread = (await threads()).at(-1)!;
    const activity = {
      type: 'message',
      id: String(++ids),
      channelId: 'msteams',
      serviceUrl: SERVICE,
      from: { id: '29:sam' },
      recipient: { id: `28:${APP_ID}` },
      conversation: { id: `${TEAMS_CHANNEL};messageid=${thread.threadId}` },
      channelData: { tenant: { id: TENANT }, team: { id: '19:team@thread.tacv2' } },
      ...extra,
    };
    const res = await teamsRoute(
      new Request('http://comms.test/api/integrations/teams/messages', {
        method: 'POST',
        headers: { authorization: auth, 'content-type': 'application/json' },
        body: JSON.stringify(activity),
      }),
    );
    return res.status;
  }

  it('posts a card, mirrors into the thread and sends replies back', async () => {
    await customerSays('Is my order ready?');
    const [root] = called('POST ');
    expect(root).toMatchObject({
      isGroup: true,
      tenantId: TENANT,
      channelData: { channel: { id: TEAMS_CHANNEL } },
    });
    const { threadId } = (await threads())[0]!;
    await customerSays('It is *55*');
    const path = `/${TEAMS_CHANNEL};messageid=${threadId}/activities`;
    expect(called(`POST ${path}`)[0]!.text).toBe('**Ada**\n\nIt is \\*55\\*');

    expect(
      await send({
        text: '<at>Comms</at> Yes &amp; come by',
        entities: [{ type: 'mention', text: '<at>Comms</at>', mentioned: { id: `28:${APP_ID}` } }],
        attachments: [{ contentType: 'text/html' }],
      }),
    ).toBe(200);
    const sent = (await inThread()).at(-1)!;
    expect(sent).toMatchObject({ body: 'Yes & come by', authorUserId: agent.id, status: 'queued' });
    // Not echoed back into the thread it came from.
    await db.update(messages).set({ status: 'sent' }).where(eq(messages.id, sent.id));
    calls = [];
    await drain({ delayed: true });
    expect(calls).toEqual([]);

    expect(await send({ value: { comms: 'close' } })).toBe(200);
    expect((await reload()).status).toBe('closed');
    await drain();
    const [update] = called(`PUT ${path}/${threadId}`);
    expect(JSON.stringify(update)).toContain('Reopen');
  });

  it('refuses forged requests, other tenants and guests', async () => {
    await customerSays('Hi');
    expect(await send({ text: 'hi' }, 'Bearer a.b.c')).toBe(401);
    await send({ text: 'hi', channelData: { tenant: { id: 'someone-else' } } });
    teamsMembers['29:guest'] = {
      name: 'Eve',
      email: 'sam@shop.test',
      userPrincipalName: 'sam_shop.test#EXT#@x.onmicrosoft.com',
      tenantId: TENANT,
    };
    await send({ text: 'hi', from: { id: '29:guest' } });
    expect((await inThread()).filter((m) => m.direction === 'outbound')).toEqual([]);
    const { threadId } = (await threads())[0]!;
    const told = called(`POST /${TEAMS_CHANNEL};messageid=${threadId}/activities`);
    expect(told.at(-1)!.text).toMatch(/isn’t linked to a Comms teammate/);
  });
});
