import { afterEach, describe, expect, it, vi } from 'vitest';
import { contactIdentities, contacts, conversations, eq, getDb, messages } from '@comms/db';
import {
  getLoaded,
  installPlugin,
  processIntegrationJob,
  pullAllCrms,
  pushContactToCrms,
  updatePluginSettings,
} from '@comms/plugins';
import { makeInbox, useCleanDatabase } from './fixtures.js';

useCleanDatabase();
afterEach(() => vi.unstubAllGlobals());

type Call = { method: string; path: string; body: any };

/** Stand-in for a vendor's API: `answer` gets each call, and calls are recorded. */
function fakeApi(answer: (c: Call) => unknown) {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const call = {
      method: init?.method ?? 'GET',
      path: new URL(String(input)).pathname,
      body: init?.body ? JSON.parse(String(init.body)) : null,
    };
    calls.push(call);
    return new Response(JSON.stringify(answer(call) ?? {}), { status: 200 });
  });
  return calls;
}

async function makeContact(displayName: string | null, phone: string) {
  const db = getDb();
  const [contact] = await db.insert(contacts).values({ displayName }).returning();
  await db
    .insert(contactIdentities)
    .values({ contactId: contact!.id, kind: 'phone', value: phone });
  return contact!;
}

const nameOf = async (id: string) =>
  (await getDb().select().from(contacts).where(eq(contacts.id, id)))[0]!.displayName;

async function install(pluginId: string, settings: Record<string, unknown> = {}) {
  const r = await installPlugin({ pluginId, settings: { accessToken: 'key', ...settings } }, null);
  if (!r.ok) throw new Error(r.error);
  return r.installation;
}

const crmLog = (installationId: string, conversationId: string) =>
  processIntegrationJob({
    data: { type: 'crmLog', installationId, conversationId },
    attemptsMade: 0,
    opts: {},
  });

describe('HubSpot', () => {
  it('logs a closed conversation as an SMS, and a reopened one only from where it left off', async () => {
    const calls = fakeApi((c) =>
      c.path.endsWith('/contacts/search') ? { results: [{ id: '101', properties: {} }] } : {},
    );
    const app = await install('hubspot');
    const { inbox } = await makeInbox();
    const contact = await makeContact('Ada', '+15551234567');
    const db = getDb();
    const [conv] = await db
      .insert(conversations)
      .values({ inboxId: inbox.id, contactId: contact.id, providerChatGuid: 'g', status: 'closed' })
      .returning();
    const say = (body: string, at: string) =>
      db.insert(messages).values({
        conversationId: conv!.id,
        direction: 'inbound',
        authorType: 'contact',
        body,
        createdAt: new Date(at),
      });
    const logged = () =>
      calls
        .filter((c) => c.path.endsWith('/communications'))
        .map((c) => c.body.properties.hs_communication_body as string);

    await say('first question', '2026-12-01T10:00:00Z');
    await db.insert(messages).values([
      {
        conversationId: conv!.id,
        direction: 'outbound',
        authorType: 'system',
        body: 'marked the ticket as closed',
        createdAt: new Date('2026-12-01T10:02:00Z'),
      },
      {
        conversationId: conv!.id,
        direction: 'outbound',
        authorType: 'system',
        body: 'We are back at 9am',
        metadata: { autoReply: 'true' },
        createdAt: new Date('2026-12-01T10:01:00Z'),
      },
    ]);
    expect(await crmLog(app.id, conv!.id)).toBe('logged');
    await crmLog(app.id, conv!.id);
    expect(logged()).toHaveLength(1);
    expect(logged()[0]).toContain('We are back at 9am');
    expect(logged()[0]).not.toContain('marked the ticket');

    await say('second question', '2026-12-02T10:00:00Z');
    await crmLog(app.id, conv!.id);
    expect(logged()).toHaveLength(2);
    expect(logged()[1]).toContain('second question');
    expect(logged()[1]).not.toContain('first question');
  });

  it('keeps a name corrected in Comms until it is edited in HubSpot', async () => {
    let firstname = 'Ada';
    let minute = 0;
    fakeApi((c) =>
      c.path.endsWith('/contacts/search')
        ? {
            results: [
              {
                id: '101',
                properties: {
                  firstname,
                  phone: '+15551234567',
                  lastmodifieddate: new Date(Date.UTC(2026, 11, 1, 0, minute++)).toISOString(),
                },
              },
            ],
          }
        : {},
    );
    await install('hubspot');
    const contact = await makeContact('A', '+15551234567');
    await pullAllCrms();
    expect(await nameOf(contact.id)).toBe('Ada');

    await getDb()
      .update(contacts)
      .set({ displayName: 'Ada L.' })
      .where(eq(contacts.id, contact.id));
    await pullAllCrms(); // the record was touched, but not its name
    expect(await nameOf(contact.id)).toBe('Ada L.');

    firstname = 'Augusta';
    await pullAllCrms();
    expect(await nameOf(contact.id)).toBe('Augusta');
  });

  it('accepts settings added since the app was installed', async () => {
    const app = await install('hubspot');
    const { pluginInstallations } = await import('@comms/db');
    const old = structuredClone(app.manifest) as { settings: { key: string }[] };
    old.settings = old.settings.filter((s) => s.key === 'accessToken');
    await getDb().update(pluginInstallations).set({ manifest: old, settings: {} });

    expect(await updatePluginSettings(app.id, { textingProperties: true })).toEqual({ ok: true });
    const l = await getLoaded(app.id);
    expect(l!.ctx.settings).toMatchObject({ accessToken: 'key', textingProperties: true });
  });
});

describe('Attio', () => {
  it('links people and brings in names edited afterwards', async () => {
    let name = { full_name: 'Ada Lovelace', active_from: '2026-01-01T00:00:00Z' };
    const record = (id: string) => ({ id: { record_id: id }, values: { name: [name] } });
    const calls = fakeApi((c) =>
      c.path.endsWith('/people/records/query') ? { data: [record('per_1')] } : { data: [] },
    );
    await install('attio');
    const nameless = await makeContact(null, '+15551234567');
    const named = await makeContact('Ada (VIP)', '+15551234568');
    expect(await pushContactToCrms(nameless.id)).toMatchObject([{ pluginId: 'attio', ok: true }]);
    await pushContactToCrms(named.id);

    // First look: fills in what's missing, leaves names people already chose.
    await pullAllCrms();
    expect(calls.at(-1)!.body.filter).toEqual({ record_id: { $in: ['per_1'] } });
    expect(await nameOf(nameless.id)).toBe('Ada Lovelace');
    expect(await nameOf(named.id)).toBe('Ada (VIP)');

    name = { full_name: 'Ada King', active_from: '2027-01-01T00:00:00Z' };
    await pullAllCrms();
    expect(await nameOf(nameless.id)).toBe('Ada King');
    expect(await nameOf(named.id)).toBe('Ada King');
  });

  it('walks every linked person across pages', async () => {
    const asked = new Set<string>();
    fakeApi((c) => {
      for (const id of c.body?.filter?.record_id?.$in ?? []) asked.add(id);
      return { data: [] };
    });
    const app = await install('attio');
    const { pluginLinks } = await import('@comms/db');
    const db = getDb();
    const people = await db
      .insert(contacts)
      .values(Array.from({ length: 250 }, () => ({})))
      .returning();
    await db
      .insert(pluginLinks)
      .values(
        people.map((p, i) => ({ installationId: app.id, contactId: p.id, externalId: `per_${i}` })),
      );
    await pullAllCrms();
    expect(asked.size).toBe(250);
  });
});
