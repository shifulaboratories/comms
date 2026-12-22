import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  channelConnections,
  closeDb,
  contactIdentities,
  contacts,
  conversations,
  eq,
  getDb,
  inboxes,
  messages,
  pluginInstallations,
  users,
} from '@comms/db';
import { _resetConfigCache, getRedis, integrationsQueue, outboundQueue } from '@comms/core';
import {
  appReminderHoldReason,
  cancelReminder,
  connectAppWebhooks,
  disconnectAppWebhooks,
  ensureAppWebhooks,
  installPlugin,
  processIntegrationJob,
  runPluginAction,
  webhookStatus,
} from '@comms/plugins';
import { signPayload } from '@comms/plugin-sdk';
import { resetDatabase } from '../../../../packages/db/test/support/reset.js';
import { POST } from '../../src/app/api/apps/[installationId]/webhook/route';

/**
 * A booking's whole trip: an app registers its webhook, the vendor calls it,
 * and the booking lands in the right conversation with a reminder queued.
 * Calendly is a stubbed fetch; Postgres, Redis and the route are real.
 */
vi.mock('@/auth', () => ({ auth: async () => null }));

const db = getDb();
const vendor = { signingKey: '', url: '', deleted: 0, fail: false };

const START = new Date(Date.now() + 3 * 24 * 3600_000);
START.setUTCMinutes(0, 0, 0);

beforeEach(async () => {
  await resetDatabase(db);
  await getRedis().flushdb();
  Object.assign(vendor, { signingKey: '', url: '', deleted: 0, fail: false });
  publicAddress('https://comms.acme.test');
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (vendor.fail) return Response.json({ message: 'Permission denied' }, { status: 403 });
    if (url.endsWith('/users/me'))
      return Response.json({
        resource: {
          uri: 'https://api.calendly.com/users/U',
          name: 'Grace',
          scheduling_url: 'https://calendly.com/grace',
          current_organization: 'https://api.calendly.com/organizations/O',
        },
      });
    if (init?.method === 'DELETE') {
      vendor.deleted++;
      return new Response(null, { status: 204 });
    }
    if (init?.method === 'POST' && url.endsWith('/webhook_subscriptions')) {
      const b = JSON.parse(String(init.body)) as { signing_key: string; url: string };
      vendor.signingKey = b.signing_key;
      vendor.url = b.url;
      return Response.json({
        resource: { uri: 'https://api.calendly.com/webhook_subscriptions/W' },
      });
    }
    return Response.json({ collection: [] });
  });
});
afterAll(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  _resetConfigCache();
  await closeDb();
});

/** The address vendors are given. The config is cached, so drop it too. */
function publicAddress(url: string) {
  vi.stubEnv('WEBHOOK_BASE_URL', url);
  _resetConfigCache();
}

async function person(name: string, phone: string, assigneeId?: string) {
  let inbox = await db.query.inboxes.findFirst();
  if (!inbox) {
    [inbox] = await db.insert(inboxes).values({ name: 'Support' }).returning();
    await db.insert(channelConnections).values({
      inboxId: inbox!.id,
      serverUrl: 'http://127.0.0.1:9',
      credentialsEncrypted: 'x',
      webhookSecret: 's',
    });
  }
  const [c] = await db.insert(contacts).values({ displayName: name }).returning();
  await db.insert(contactIdentities).values({ contactId: c!.id, kind: 'phone', value: phone });
  const [conv] = await db
    .insert(conversations)
    .values({
      inboxId: inbox!.id,
      contactId: c!.id,
      providerChatGuid: `iMessage;-;${phone}`,
      lastMessageAt: new Date(),
      assigneeId,
    })
    .returning();
  return conv!;
}

async function teammate(email: string) {
  const [u] = await db.insert(users).values({ email, name: email, status: 'active' }).returning();
  return u!;
}

async function install(settings: Record<string, unknown> = {}) {
  const r = await installPlugin(
    {
      pluginId: 'calendly',
      settings: { token: 't', link: 'https://calendly.com/grace/fit', ...settings },
    },
    null,
  );
  if (!r.ok) throw new Error(r.error);
  await connectAppWebhooks(r.installation.id);
  return r.installation.id;
}

const booking = (event: string, over: Record<string, unknown> = {}) =>
  JSON.stringify({
    event,
    created_at: new Date().toISOString(),
    payload: {
      uri: 'invitee-1',
      name: 'Ada',
      email: 'ada@example.com',
      text_reminder_number: '+1 555-123-0001',
      timezone: 'UTC',
      scheduled_event: { name: 'Fitting', start_time: START.toISOString() },
      ...over,
    },
  });

/** Deliver as Calendly would, then run whatever the route queued. */
async function deliver(id: string, body: string, key = vendor.signingKey) {
  const res = await POST(
    new Request(vendor.url || 'https://x.test', {
      method: 'POST',
      body,
      headers: { 'calendly-webhook-signature': await signPayload(key, body), cookie: 'a=b' },
    }),
    { params: Promise.resolve({ installationId: id }) },
  );
  const jobs = (await integrationsQueue().getJobs(['waiting'])).filter(
    (j) => j.data.type === 'appWebhook',
  );
  for (const j of jobs) {
    if (j.data.type === 'appWebhook') expect(j.data.headers.cookie).toBeUndefined();
    await processIntegrationJob({ data: j.data, attemptsMade: 0, opts: {} });
    await j.remove();
  }
  return res.status;
}

const thread = (conversationId: string) =>
  db.query.messages.findMany({ where: eq(messages.conversationId, conversationId) });

describe('app webhooks', () => {
  it('registers the public address and shows a booking to the person who owns the thread', async () => {
    const grace = await teammate('grace@acme.test');
    const conv = await person('Ada', '+15551230001', grace.id);
    const id = await install();
    expect(vendor.url).toBe(`https://comms.acme.test/api/apps/${id}/webhook`);
    expect(await webhookStatus(id)).toEqual({ url: vendor.url, connected: true });

    expect(await deliver(id, booking('invitee.created'))).toBe(200);
    const [line, ...rest] = await thread(conv.id);
    expect(rest).toEqual([]); // reminders are off unless asked for
    expect(line).toMatchObject({ authorType: 'system', status: 'sent' });
    expect(line!.body).toMatch(/^Ada booked Fitting for .* \(Calendly\)$/);
    expect(await db.query.notifications.findMany()).toMatchObject([
      { userId: grace.id, conversationId: conv.id },
    ]);

    // Calendly retries: nothing new.
    await deliver(id, booking('invitee.created'));
    expect(await thread(conv.id)).toHaveLength(1);
    expect(await db.query.notifications.findMany()).toHaveLength(1);
  });

  it('refuses forged, unknown and switched-off deliveries alike', async () => {
    const conv = await person('Ada', '+15551230001');
    const id = await install();
    expect(await deliver(id, booking('invitee.created'), 'wrong')).toBe(401);
    expect(await deliver('plg_nope', booking('invitee.created'))).toBe(401);
    await db.update(pluginInstallations).set({ enabled: false });
    expect(await deliver(id, booking('invitee.created'))).toBe(401);
    expect(await thread(conv.id)).toEqual([]);
  });

  it('follows the link back to its conversation, whoever books with it', async () => {
    const grace = await teammate('grace@acme.test');
    const conv = await person('Ada', '+15551230001');
    await person('Someone else', '+15551230002');
    const id = await install();
    const r = await runPluginAction({
      installationId: id,
      actionId: 'booking-link',
      contactId: conv.contactId,
      conversationId: conv.id,
      values: {},
      user: { id: grace.id, name: 'Grace', email: grace.email },
    });
    if (!r.ok) throw new Error(r.error);
    const ref = new URL(r.result.insertText!).searchParams.get('utm_content');
    await deliver(
      id,
      booking('invitee.created', {
        text_reminder_number: '+15551230002',
        tracking: { utm_content: ref },
      }),
    );
    expect(await thread(conv.id)).toHaveLength(1);
    // Unassigned, but Grace sent the link, so Grace hears about it.
    expect(await db.query.notifications.findMany()).toMatchObject([{ userId: grace.id }]);
  });

  it('marks an unassigned conversation unread when there is nobody to notify', async () => {
    const conv = await person('Ada', '+15551230001');
    await deliver(await install(), booking('invitee.created'));
    const after = await db.query.conversations.findFirst({ where: eq(conversations.id, conv.id) });
    expect(after!.unreadCount).toBe(1);
  });

  it('schedules a reminder, moves it with the booking, and drops it on cancel', async () => {
    const conv = await person('Ada', '+15551230001');
    const id = await install({ remindBefore: '60' });
    const pending = async () => (await thread(conv.id)).filter((m) => m.status === 'queued');

    await deliver(id, booking('invitee.created'));
    const [first] = await pending();
    expect(first!.scheduledFor!.getTime()).toBe(START.getTime() - 3600_000);
    expect(first!.body).toMatch(/^Reminder: Fitting is /);
    const job = await outboundQueue().getJob(first!.id);
    expect(job!.opts.delay).toBeGreaterThan(2 * 24 * 3600_000);

    const later = new Date(START.getTime() + 24 * 3600_000);
    await deliver(
      id,
      booking('invitee.created', {
        uri: 'invitee-2',
        old_invitee: 'invitee-1',
        scheduled_event: { name: 'Fitting', start_time: later.toISOString() },
      }),
    );
    await deliver(id, booking('invitee.canceled', { rescheduled: true }));
    const [moved, ...more] = await pending();
    expect(more).toEqual([]);
    expect(moved!.scheduledFor!.getTime()).toBe(later.getTime() - 3600_000);
    expect(await outboundQueue().getJob(first!.id)).toBeUndefined();

    await deliver(id, booking('invitee.canceled', { uri: 'invitee-2' }));
    expect(await pending()).toEqual([]);
    expect(await outboundQueue().getJob(moved!.id)).toBeUndefined();
  });

  it('never queues a reminder for someone who said STOP, or for a booking about to start', async () => {
    const conv = await person('Ada', '+15551230001');
    const id = await install({ remindBefore: '60' });
    await deliver(
      id,
      booking('invitee.created', {
        uri: 'soon',
        scheduled_event: {
          name: 'Fitting',
          start_time: new Date(Date.now() + 600_000).toISOString(),
        },
      }),
    );
    await db.update(contacts).set({ optedOutAt: new Date() });
    await deliver(id, booking('invitee.created'));
    expect((await thread(conv.id)).map((m) => m.authorType)).toEqual(['system', 'system']);
  });

  it('holds a reminder that is late or whose app is off', async () => {
    const conv = await person('Ada', '+15551230001');
    const id = await install({ remindBefore: '60' });
    await deliver(id, booking('invitee.created'));
    const m = (await thread(conv.id)).find((x) => x.status === 'queued')!;
    expect(await appReminderHoldReason(m.metadata)).toBeNull();
    expect(await appReminderHoldReason(m.metadata, START.getTime() + 1)).toMatch(/already started/);
    expect(await appReminderHoldReason({})).toBeNull();
    await db.update(pluginInstallations).set({ settings: { remindBefore: 'off' } });
    expect(await appReminderHoldReason(m.metadata)).toMatch(/reminders were switched off/);
    await db.update(pluginInstallations).set({ enabled: false });
    expect(await appReminderHoldReason(m.metadata)).toMatch(/Calendly was switched off/);
    expect(await cancelReminder(id)).toBe(1);
  });

  it('explains a missing public address, then connects once there is one', async () => {
    publicAddress('http://localhost:3000');
    const id = await install();
    expect(await webhookStatus(id)).toMatchObject({
      connected: false,
      error: expect.stringMatching(/Public address/),
    });
    publicAddress('https://new.acme.test');
    await ensureAppWebhooks();
    expect(await webhookStatus(id)).toMatchObject({ connected: true });
    expect(vendor.url).toContain('https://new.acme.test/');
    await disconnectAppWebhooks(id);
    expect(vendor.deleted).toBeGreaterThan(0);
  });

  it('keeps the vendor’s own words when it refuses', async () => {
    vendor.fail = true;
    expect(await webhookStatus(await install())).toMatchObject({
      connected: false,
      error: 'Calendly 403: Permission denied',
    });
  });
});
