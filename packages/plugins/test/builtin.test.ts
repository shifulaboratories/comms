import { describe, it, expect } from 'vitest';
import {
  memoryStorage,
  type CommsEvent,
  type ConversationLog,
  type PluginContext,
  type Subject,
} from '@comms/plugin-sdk';
import shopify, { shopifyCustomerQuery } from '../src/builtin/shopify';
import stripe, { stripeCustomerQuery } from '../src/builtin/stripe';
import hubspot, { hubspotFilterGroups, timelineRecord } from '../src/builtin/hubspot';
import salesforce, { soslEscape, soqlString } from '../src/builtin/salesforce';
import pipedrive from '../src/builtin/pipedrive';
import attio, { attioPersonFilter } from '../src/builtin/attio';
import { BUILTIN_PLUGINS } from '../src/builtin/index';

type Call = { url: string; method: string; headers: Record<string, string>; body: string | null };

/** A fetch that answers from a list of [url-matcher, response] pairs and records every call. */
function stubFetch(routes: [RegExp, unknown | ((call: Call) => unknown), number?][]) {
  const calls: Call[] = [];
  const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    const body = init?.body == null ? null : String(init.body);
    const call = { url, method: init?.method ?? 'GET', headers, body };
    calls.push(call);
    const hit = routes.find(([re]) => re.test(url));
    if (!hit)
      return new Response(JSON.stringify({ message: `no stub for ${url}` }), { status: 404 });
    const payload = typeof hit[1] === 'function' ? (hit[1] as (c: Call) => unknown)(call) : hit[1];
    return new Response(JSON.stringify(payload), { status: hit[2] ?? 200 });
  }) as typeof fetch;
  return { f, calls };
}

function ctx(settings: Record<string, unknown>, f: typeof fetch): PluginContext {
  return {
    settings: settings as PluginContext['settings'],
    fetch: f,
    storage: memoryStorage(),
    appUrl: 'https://comms.test',
    log: { info() {}, warn() {}, error() {} },
  };
}

const ada: Subject = {
  contactId: 'cont_1',
  name: 'Ada Lovelace',
  company: null,
  emails: ['ada@example.com'],
  phones: ['+15551234567'],
};

function convLog(over: Partial<ConversationLog> = {}): ConversationLog {
  return {
    conversationId: 'conv_1',
    number: 12,
    subject: 'Ada',
    status: 'closed',
    url: 'https://comms.test/inbox/conv_1',
    startedAt: '2026-11-29T10:00:00.000Z',
    endedAt: '2026-11-29T10:05:00.000Z',
    channel: 'imessage',
    messages: [
      {
        at: '2026-11-29T10:00:00.000Z',
        direction: 'inbound',
        author: 'Ada',
        text: 'Where is my <order>?',
      },
      { at: '2026-11-29T10:05:00.000Z', direction: 'outbound', author: 'Sam', text: 'On its way' },
    ],
    ...over,
  };
}

describe('built-in manifests', () => {
  it('are valid, with unique ids', () => {
    const ids = BUILTIN_PLUGINS.map((p) => p.manifest.id);
    expect(ids).toEqual([
      'shopify',
      'stripe',
      'hubspot',
      'salesforce',
      'pipedrive',
      'attio',
      'slack',
      'teams',
      'calendly',
      'calcom',
      'google-calendar',
    ]);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('shopify', () => {
  it('builds an OR query from emails and phones', () => {
    expect(shopifyCustomerQuery(ada)).toBe('email:"ada@example.com" OR phone:"+15551234567"');
    expect(shopifyCustomerQuery({ ...ada, emails: [], phones: [] })).toBeNull();
  });

  it('maps the customer and orders into a card', async () => {
    const { f, calls } = stubFetch([
      [
        /graphql\.json$/,
        {
          data: {
            customers: {
              nodes: [
                {
                  legacyResourceId: '42',
                  displayName: 'Ada Lovelace',
                  email: 'ada@example.com',
                  phone: null,
                  numberOfOrders: '3',
                  amountSpent: { amount: '120.50', currencyCode: 'USD' },
                  createdAt: '2024-01-02T00:00:00Z',
                  tags: ['vip'],
                  note: null,
                  orders: {
                    nodes: [
                      {
                        legacyResourceId: '9001',
                        name: '#1042',
                        createdAt: '2026-11-03T00:00:00Z',
                        displayFinancialStatus: 'PAID',
                        displayFulfillmentStatus: 'FULFILLED',
                        totalPriceSet: { shopMoney: { amount: '40.00', currencyCode: 'USD' } },
                      },
                    ],
                  },
                },
              ],
            },
          },
        },
      ],
    ]);
    const r = await shopify.lookup!(ctx({ shopDomain: 'acme', accessToken: 'shpat_x' }, f), ada);
    expect(calls[0]!.url).toBe('https://acme.myshopify.com/admin/api/2026-10/graphql.json');
    expect(calls[0]!.headers['x-shopify-access-token']).toBe('shpat_x');
    const card = r.cards[0]!;
    expect(card.url).toBe('https://acme.myshopify.com/admin/customers/42');
    expect(card.fields).toContainEqual({ label: 'Total spent', value: '$120.50' });
    expect(card.items![0]).toMatchObject({
      title: '#1042',
      meta: '$40.00',
      badge: { label: 'Fulfilled', tone: 'success' },
    });
    expect(r.summary).toMatch(/3 orders, \$120\.50 spent.*#1042/);
  });

  it('returns no cards when nobody matches', async () => {
    const { f } = stubFetch([[/graphql/, { data: { customers: { nodes: [] } } }]]);
    expect(
      (await shopify.lookup!(ctx({ shopDomain: 'a.myshopify.com', accessToken: 't' }, f), ada))
        .cards,
    ).toEqual([]);
  });

  it('surfaces vendor errors', async () => {
    const { f } = stubFetch([[/graphql/, { errors: [{ message: 'Access denied' }] }]]);
    await expect(
      shopify.lookup!(ctx({ shopDomain: 'a', accessToken: 't' }, f), ada),
    ).rejects.toThrow('Shopify: Access denied');
  });
});

describe('stripe', () => {
  it('escapes quotes in search queries', () => {
    expect(stripeCustomerQuery({ ...ada, emails: ["o'neil@x.com"], phones: [] })).toBe(
      "email:'o\\'neil@x.com'",
    );
  });

  it('shows subscriptions and payments, linking to test mode when not live', async () => {
    const { f, calls } = stubFetch([
      [
        /customers\/search/,
        {
          data: [
            {
              id: 'cus_1',
              name: 'Ada',
              email: 'ada@example.com',
              created: 1700000000,
              delinquent: true,
              balance: 0,
              currency: 'usd',
              livemode: false,
            },
          ],
        },
      ],
      [
        /subscriptions/,
        {
          data: [
            {
              id: 'sub_1',
              status: 'past_due',
              current_period_end: 1800000000,
              cancel_at_period_end: false,
              items: {
                data: [
                  {
                    price: {
                      nickname: 'Pro',
                      unit_amount: 2900,
                      currency: 'usd',
                      recurring: { interval: 'month' },
                      product: 'prod',
                    },
                  },
                ],
              },
            },
          ],
        },
      ],
      [
        /charges/,
        {
          data: [
            {
              id: 'ch_1',
              amount: 2900,
              currency: 'usd',
              created: 1700000000,
              status: 'failed',
              refunded: false,
              description: null,
              payment_intent: 'pi_1',
            },
          ],
        },
      ],
    ]);
    const r = await stripe.lookup!(ctx({ secretKey: 'rk_test_abc' }, f), ada);
    expect(calls[0]!.headers.authorization).toBe('Bearer rk_test_abc');
    expect(decodeURIComponent(calls[0]!.url)).toContain(
      "email:'ada@example.com' OR phone:'+15551234567'",
    );
    expect(r.cards[0]!.url).toBe('https://dashboard.stripe.com/test/customers/cus_1');
    expect(r.cards[0]!.badge).toEqual({ label: 'Delinquent', tone: 'danger' });
    expect(r.cards[0]!.items![0]).toMatchObject({
      title: 'Pro',
      meta: '$29.00/month',
      badge: { tone: 'danger' },
    });
    expect(r.cards[1]!.items![0]).toMatchObject({
      title: '$29.00',
      badge: { label: 'Failed', tone: 'danger' },
    });
    expect(r.summary).toMatch(/delinquent/);
  });
});

describe('hubspot', () => {
  it('ORs email and both phone properties, capped at five groups', () => {
    const g = hubspotFilterGroups({ ...ada, emails: ['a@x.com', 'b@x.com', 'c@x.com'] });
    expect(g).toHaveLength(4);
    expect(g.map((x) => x.filters[0]!.propertyName)).toEqual([
      'email',
      'email',
      'phone',
      'mobilephone',
    ]);
  });

  const contact = {
    id: '101',
    properties: {
      firstname: 'Ada',
      lastname: 'Lovelace',
      email: 'ada@example.com',
      company: 'Analytical',
      lifecyclestage: 'customer',
      lastmodifieddate: '2026-11-29T10:00:00Z',
    },
  };

  it('looks up the contact and deals', async () => {
    const { f } = stubFetch([
      [/account-info/, { portalId: 777 }],
      [/contacts\/search/, { results: [contact] }],
      [
        /deals\/search/,
        {
          results: [
            {
              id: '5',
              properties: {
                dealname: 'Renewal',
                amount: '5000',
                dealstage: 'contractsent',
                closedate: '2026-12-31',
                hs_is_closed_won: 'false',
                hs_is_closed: 'false',
              },
            },
          ],
        },
      ],
    ]);
    const r = await hubspot.lookup!(ctx({ accessToken: 'pat' }, f), ada);
    expect(r.cards[0]!.url).toBe('https://app.hubspot.com/contacts/777/record/0-1/101');
    expect(r.cards[0]!.items![0]).toMatchObject({
      title: 'Renewal',
      meta: '$5,000.00',
      href: 'https://app.hubspot.com/contacts/777/record/0-3/5',
    });
    expect(r.summary).toMatch(/Customer.*Analytical.*Renewal/);
  });

  it('creates a contact when missing, then logs the texts as an SMS on their timeline', async () => {
    const { f, calls } = stubFetch([
      [/account-info/, { portalId: 777 }],
      [/contacts\/search/, { results: [] }],
      [/objects\/contacts$/, { id: '202', properties: {} }],
      [/objects\/communications$/, { id: 'm1' }],
    ]);
    const c = ctx({ accessToken: 'pat' }, f);
    const res = await hubspot.crm!.upsertContact(c, ada);
    expect(res).toMatchObject({ externalId: '202', created: true });
    const create = calls.find((x) => x.url.endsWith('/crm/v3/objects/contacts'))!;
    expect(JSON.parse(create.body!).properties).toEqual({
      firstname: 'Ada',
      lastname: 'Lovelace',
      email: 'ada@example.com',
      phone: '+15551234567',
    });

    await hubspot.crm!.logConversation!(c, '202', convLog());
    const logged = JSON.parse(calls.find((x) => x.url.endsWith('/communications'))!.body!);
    expect(logged.associations).toEqual([
      {
        to: { id: '202' },
        types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 81 }],
      },
    ]);
    expect(logged.properties).toMatchObject({
      hs_communication_channel_type: 'SMS',
      hs_communication_logged_from: 'CRM',
      hs_timestamp: '2026-11-29T10:05:00.000Z',
    });
    expect(logged.properties.hs_communication_body).toContain('Where is my &lt;order&gt;?<br>');
    expect(logged.properties.hs_communication_body).toContain('iMessage conversation #12');
    expect(calls.some((x) => x.url.includes('/properties/'))).toBe(false);
  });

  it('picks the timeline record by channel, content and setting', () => {
    const type = (over: Partial<ConversationLog>, as = 'message') => {
      const r = timelineRecord(convLog(over), as);
      return [r.objectType, r.associationTypeId, r.properties.hs_communication_channel_type];
    };
    expect(type({ channel: undefined })).toEqual(['communications', 81, 'SMS']);
    expect(type({ channel: 'whatsapp' })).toEqual(['communications', 81, 'WHATS_APP']);
    expect(type({ channel: 'signal' })).toEqual(['notes', 202, undefined]);
    expect(type({}, 'note')).toEqual(['notes', 202, undefined]);
    const note = { at: '', direction: 'note' as const, author: 'Sam', text: 'VIP' };
    expect(type({ messages: [note] })).toEqual(['notes', 202, undefined]);
  });

  it('respects the switches', async () => {
    const { f, calls } = stubFetch([
      [/account-info/, { portalId: 1 }],
      [/contacts\/search/, { results: [] }],
    ]);
    await expect(
      hubspot.crm!.upsertContact(ctx({ accessToken: 'p', createContacts: false }, f), ada),
    ).rejects.toThrow(/creation is off/);
    await hubspot.crm!.logConversation!(
      ctx({ accessToken: 'p', logConversations: 'off' }, f),
      '1',
      {
        conversationId: 'c',
        number: 1,
        subject: '',
        status: 'closed',
        url: null,
        startedAt: '',
        endedAt: '',
        messages: [],
      },
    );
    expect(calls.some((c) => /notes|communications/.test(c.url))).toBe(false);
    expect(
      await hubspot.crm!.pullContacts!(ctx({ accessToken: 'p', pullContacts: false }, f), 'cur'),
    ).toEqual({ contacts: [], cursor: 'cur' });
  });

  it('pulls changed contacts and advances the cursor', async () => {
    const { f, calls } = stubFetch([
      [/account-info/, { portalId: 1 }],
      [/contacts\/search/, { results: [contact] }],
    ]);
    const r = await hubspot.crm!.pullContacts!(
      ctx({ accessToken: 'p' }, f),
      '2026-11-28T00:00:00Z',
    );
    expect(
      JSON.parse(calls.find((c) => c.url.includes('search'))!.body!).filterGroups[0].filters[0],
    ).toEqual({
      propertyName: 'lastmodifieddate',
      operator: 'GT',
      value: String(Date.parse('2026-11-28T00:00:00Z')),
    });
    expect(r.contacts[0]).toMatchObject({
      externalId: '101',
      name: 'Ada Lovelace',
      company: 'Analytical',
      emails: ['ada@example.com'],
    });
    expect(r.cursor).toBe('2026-11-29T10:00:00Z');
    expect(r.hasMore).toBe(false);
  });
});

describe('hubspot texting properties', () => {
  function event(type: CommsEvent['type'], at: string, over: object = {}): CommsEvent {
    return {
      id: `evt_${at}`,
      type,
      createdAt: at,
      data: {
        conversation: {
          id: 'conv_1',
          number: 12,
          url: 'https://comms.test/inbox/conv_1',
          status: 'open',
          priority: 'normal',
          inboxId: 'in_1',
          isGroup: false,
          title: null,
          assignee: null,
          tags: [],
          contact: { ...ada, id: 'cont_1', attributes: {} },
          createdAt: at,
          lastMessageAt: at,
          ...over,
        },
        message: {
          id: 'm',
          conversationId: 'conv_1',
          direction: 'inbound',
          text: 'hi',
          sender: null,
          attachments: [],
          createdAt: at,
        },
      },
    };
  }
  const on = { accessToken: 'k', textingProperties: true };

  it('makes no calls when off, or for group chats', async () => {
    const { f, calls } = stubFetch([]);
    const e = event('message.received', '2026-11-29T10:00:00.000Z');
    await hubspot.onEvent!(ctx({ accessToken: 'k' }, f), e);
    await hubspot.onEvent!(
      ctx(on, f),
      event('message.received', '2026-11-29T10:00:00.000Z', { isGroup: true }),
    );
    expect(calls).toEqual([]);
  });

  it('creates the properties once, then updates the contact without searching again', async () => {
    const { f, calls } = stubFetch([
      [/properties\/contacts\/groups$/, { message: 'exists' }, 409],
      [/properties\/contacts$/, {}, 201],
      [/contacts\/search/, { results: [{ id: '101', properties: {} }] }],
      [/objects\/contacts\/101$/, {}],
    ]);
    const c = ctx(on, f);
    await hubspot.onEvent!(c, event('message.received', '2026-11-29T10:00:00.000Z'));
    expect(calls.filter((x) => /properties\/contacts$/.test(x.url))).toHaveLength(4);
    const patches = () =>
      calls.filter((x) => x.method === 'PATCH').map((x) => JSON.parse(x.body!).properties);
    expect(patches()).toEqual([
      {
        comms_last_text_received: '2026-11-29T10:00:00.000Z',
        comms_conversation_status: 'open',
        comms_conversation_url: 'https://comms.test/inbox/conv_1',
      },
    ]);

    calls.length = 0;
    await hubspot.onEvent!(c, event('message.sent', '2026-11-29T10:01:00.000Z'));
    // An older message arriving late doesn't move the date back.
    await hubspot.onEvent!(c, event('message.received', '2026-11-29T09:00:00.000Z'));
    expect(calls).toHaveLength(1);
    expect(patches()).toEqual([{ comms_last_text_sent: '2026-11-29T10:01:00.000Z' }]);
  });

  it('finds the contact again after it was merged in HubSpot', async () => {
    const { f, calls } = stubFetch([
      [/objects\/contacts\/old$/, { message: 'not found' }, 404],
      [/objects\/contacts\/new$/, {}],
      [/contacts\/search/, { results: [{ id: 'new', properties: {} }] }],
    ]);
    const c = ctx(on, f);
    await c.storage.set('propertiesReady', true);
    await c.storage.set('contact:cont_1', 'old');
    await hubspot.onEvent!(c, event('message.received', '2026-11-29T10:00:00.000Z'));
    expect(calls.at(-1)).toMatchObject({ method: 'PATCH' });
    expect(calls.at(-1)!.url).toMatch(/contacts\/new$/);
  });

  it('names the missing scope on Test connection', async () => {
    const { f } = stubFetch([
      [/objects\/contacts\?limit=1/, { results: [] }],
      [/properties/, { message: 'nope' }, 403],
    ]);
    await expect(hubspot.test!(ctx(on, f))).rejects.toThrow(/crm\.schemas\.contacts\.write/);
  });

  it('still logs the conversation when the properties fail, and only once', async () => {
    const { f, calls } = stubFetch([
      [/properties/, { message: 'nope' }, 403],
      [/communications$/, {}, 201],
    ]);
    await hubspot.crm!.logConversation!(ctx(on, f), '101', convLog());
    expect(calls.filter((x) => x.url.endsWith('/communications'))).toHaveLength(1);
  });
});

describe('salesforce', () => {
  it('escapes SOSL and SOQL', () => {
    expect(soslEscape('555-1234')).toBe('555\\-1234');
    expect(soqlString("o'neil")).toBe("'o\\'neil'");
  });

  it('mints a client-credentials token, finds by email, and reuses the token', async () => {
    const { f, calls } = stubFetch([
      [/oauth2\/token/, { access_token: 'tok1' }],
      [
        /query\?q=SELECT%20Id%2C%20Name%2C%20Email%2C%20Phone%2C%20Title%2C%20AccountId/,
        {
          records: [
            {
              Id: '003A',
              attributes: { type: 'Contact' },
              Name: 'Ada',
              Email: 'ada@example.com',
              AccountId: '001A',
              Account: { Name: 'Analytical' },
            },
          ],
        },
      ],
      [
        /FROM%20Opportunity/,
        {
          records: [
            {
              Id: '006A',
              Name: 'Big deal',
              StageName: 'Prospecting',
              Amount: 1000,
              CloseDate: '2026-12-01',
              IsClosed: false,
              IsWon: false,
            },
          ],
        },
      ],
    ]);
    const c = ctx(
      { instanceUrl: 'acme.my.salesforce.com', clientId: 'id', clientSecret: 'sec' },
      f,
    );
    const r = await salesforce.lookup!(c, ada);
    expect(calls[0]!.url).toBe('https://acme.my.salesforce.com/services/oauth2/token');
    expect(calls[0]!.body).toContain('grant_type=client_credentials');
    expect(calls[1]!.headers.authorization).toBe('Bearer tok1');
    expect(r.cards[0]).toMatchObject({
      title: 'Ada',
      subtitle: 'Analytical',
      url: 'https://acme.lightning.force.com/lightning/r/Contact/003A/view',
    });
    expect(r.cards[0]!.items![0]).toMatchObject({ title: 'Big deal', meta: '$1,000.00' });
    expect(calls.filter((x) => x.url.includes('oauth2')).length).toBe(1);
  });

  it('retries once with a fresh token on 401', async () => {
    const calls: string[] = [];
    const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const auth = new Headers(init?.headers).get('authorization');
      calls.push(`${url.includes('oauth2') ? 'token' : 'api'}:${auth ?? ''}`);
      if (url.includes('oauth2')) return new Response(JSON.stringify({ access_token: 'tok2' }));
      if (auth === 'Bearer tok1')
        return new Response('[{"message":"Session expired"}]', { status: 401 });
      return new Response('{}');
    }) as typeof fetch;
    const c = ctx(
      { instanceUrl: 'https://acme.my.salesforce.com', clientId: 'id', clientSecret: 'sec' },
      f,
    );
    await c.storage.set('accessToken', 'tok1');
    const res = await salesforce.lookup!(c, { ...ada, emails: [], phones: [] });
    expect(res.cards).toEqual([]);
    // A subject with an email triggers a query: 401 with tok1, then a new token, then success.
    await c.storage.set('accessToken', 'tok1');
    calls.length = 0;
    await salesforce.lookup!(c, { ...ada, phones: [] }).catch(() => null);
    expect(calls.slice(0, 3)).toEqual(['api:Bearer tok1', 'token:', 'api:Bearer tok2']);
  });
});

describe('pipedrive', () => {
  it('searches persons exactly and maps deals', async () => {
    const { f, calls } = stubFetch([
      [
        /persons\/search/,
        {
          success: true,
          data: {
            items: [
              {
                item: {
                  id: 7,
                  name: 'Ada Lovelace',
                  email: ['ada@example.com'],
                  phone: ['+15551234567'],
                  organization: { name: 'Analytical' },
                },
              },
            ],
          },
        },
      ],
      [
        /persons\/7\/deals/,
        {
          success: true,
          data: [
            {
              id: 3,
              title: 'Pilot',
              value: 900,
              currency: 'EUR',
              status: 'open',
              stage_id: 1,
              expected_close_date: null,
            },
          ],
        },
      ],
    ]);
    const r = await pipedrive.lookup!(ctx({ companyDomain: 'acme', apiToken: 'tkn' }, f), ada);
    expect(calls[0]!.url).toContain(
      'https://acme.pipedrive.com/api/v1/persons/search?term=ada%40example.com&fields=email&exact_match=true',
    );
    expect(calls[0]!.headers['x-api-token']).toBe('tkn');
    expect(r.cards[0]).toMatchObject({
      title: 'Ada Lovelace',
      subtitle: 'Analytical',
      url: 'https://acme.pipedrive.com/person/7',
    });
    expect(r.cards[0]!.items![0]).toMatchObject({
      title: 'Pilot',
      meta: '€900.00',
      href: 'https://acme.pipedrive.com/deal/3',
    });
  });

  it('creates a person with primary email and phone', async () => {
    const { f, calls } = stubFetch([
      [/persons\/search/, { success: true, data: { items: [] } }],
      [/\/persons$/, { success: true, data: { id: 9, name: 'Ada Lovelace' } }],
    ]);
    const r = await pipedrive.crm!.upsertContact(
      ctx({ companyDomain: 'https://acme.pipedrive.com', apiToken: 't' }, f),
      ada,
    );
    expect(r).toEqual({
      externalId: '9',
      url: 'https://acme.pipedrive.com/person/9',
      created: true,
    });
    const body = JSON.parse(calls.find((c) => c.method === 'POST')!.body!);
    expect(body.email[0]).toMatchObject({ value: 'ada@example.com', primary: true });
    expect(body.phone[0]).toMatchObject({ value: '+15551234567', primary: true });
  });
});

describe('attio', () => {
  const person = {
    id: { record_id: 'per_1' },
    created_at: '2026-01-01T00:00:00Z',
    web_url: 'https://app.attio.com/acme/person/per_1',
    values: {
      name: [
        {
          first_name: 'Ada',
          last_name: 'Lovelace',
          full_name: 'Ada Lovelace',
          active_from: '2026-11-01T00:00:00Z',
        },
      ],
      email_addresses: [{ email_address: 'ada@example.com' }],
      phone_numbers: [{ phone_number: '+15551234567' }],
      job_title: [{ value: 'Engineer' }],
      company: [
        {
          target_object: 'companies',
          target_record_id: 'com_1',
          active_from: '2026-11-02T00:00:00Z',
        },
      ],
    },
  };
  const company = { id: { record_id: 'com_1' }, values: { name: [{ value: 'Analytical' }] } };
  const c = (f: typeof fetch, over = {}) => ctx({ accessToken: 'tok', ...over }, f);

  it('matches on email or full phone numbers, never short codes', () => {
    expect(attioPersonFilter({ ...ada, phones: ['+15551234567', '72727'] })).toEqual({
      $or: [{ email_addresses: 'ada@example.com' }, { phone_numbers: '+15551234567' }],
    });
    expect(attioPersonFilter({ ...ada, emails: [], phones: ['72727'] })).toBeNull();
  });

  it('shows the person, company and deals, preferring the email match', async () => {
    const other = { ...person, id: { record_id: 'per_2' }, values: {} };
    const { f, calls } = stubFetch([
      [/objects\/people\/records\/query/, { data: [other, person] }],
      [/objects\/companies\/records\/query/, { data: [company] }],
      [
        /objects\/deals\/records\/query/,
        {
          data: [
            {
              id: { record_id: 'd1' },
              created_at: '2026-10-01T00:00:00Z',
              web_url: 'https://app.attio.com/acme/deals/d1',
              values: {
                name: [{ value: 'Pilot' }],
                stage: [{ status: { title: 'In Progress' } }],
                value: [{ currency_value: 900, currency_code: 'EUR' }],
              },
            },
          ],
        },
      ],
    ]);
    const r = await attio.lookup!(c(f), ada);
    expect(calls[0]!.headers.authorization).toBe('Bearer tok');
    expect(JSON.parse(calls.find((x) => x.url.includes('deals'))!.body!).filter).toEqual({
      associated_people: { target_object: 'people', target_record_id: 'per_1' },
    });
    expect(r.cards[0]).toMatchObject({
      title: 'Ada Lovelace',
      subtitle: 'Engineer at Analytical',
      url: person.web_url,
      items: [{ title: 'Pilot', meta: '€900.00', badge: { label: 'In Progress' } }],
    });
    expect(r.summary).toBe('Attio person at Analytical. Deals: Pilot (In Progress, €900.00).');
  });

  it('still shows the person when the workspace has no deals object', async () => {
    const { f } = stubFetch([
      [/people\/records\/query/, { data: [person] }],
      [/companies/, { data: [company] }],
    ]);
    const r = await attio.lookup!(c(f), ada);
    expect(r.cards[0]!.title).toBe('Ada Lovelace');
    expect(r.cards[0]!.items).toEqual([]);
  });

  it('creates a person and logs a note on them', async () => {
    const { f, calls } = stubFetch([
      [/people\/records\/query/, { data: [] }],
      [/people\/records$/, { data: person }],
      [/notes$/, { data: {} }],
    ]);
    expect(await attio.crm!.upsertContact(c(f), ada)).toEqual({
      externalId: 'per_1',
      url: person.web_url,
      created: true,
    });
    expect(JSON.parse(calls[1]!.body!).data.values).toEqual({
      name: [{ first_name: 'Ada', last_name: 'Lovelace', full_name: 'Ada Lovelace' }],
      email_addresses: [{ email_address: 'ada@example.com' }],
      phone_numbers: [{ original_phone_number: '+15551234567' }],
    });
    await attio.crm!.logConversation!(c(f), 'per_1', convLog());
    const note = JSON.parse(calls.at(-1)!.body!).data;
    expect(note).toMatchObject({
      parent_object: 'people',
      parent_record_id: 'per_1',
      title: 'iMessage conversation #12: Ada',
      format: 'plaintext',
    });
    expect(note.content).toContain('Ada: Where is my <order>?');
  });

  it('links the existing person when creation hits a unique email', async () => {
    let queries = 0;
    const { f } = stubFetch([
      [/people\/records\/query/, () => ({ data: queries++ ? [person] : [] })],
      [/people\/records$/, { message: 'uniqueness conflict' }, 400],
    ]);
    expect(await attio.crm!.upsertContact(c(f), ada)).toMatchObject({
      externalId: 'per_1',
      created: false,
    });
  });

  it('respects the switches', async () => {
    const { f, calls } = stubFetch([[/people\/records\/query/, { data: [] }]]);
    await expect(attio.crm!.upsertContact(c(f, { createContacts: false }), ada)).rejects.toThrow(
      /creation is off/,
    );
    calls.length = 0;
    await attio.crm!.logConversation!(c(f, { logConversations: 'off' }), 'x', convLog());
    expect(await attio.crm!.getContacts!(c(f, { pullContacts: false }), ['x'])).toEqual([]);
    expect(calls).toEqual([]);
  });

  it('explains a bad token and missing scopes', async () => {
    const test = (self: object) => attio.test!(c(stubFetch([[/self$/, self]]).f));
    expect(await test({ active: false })).toMatchObject({ ok: false });
    expect(
      await test({ active: true, scope: 'object_configuration:read record_permission:read-write' }),
    ).toEqual({ ok: false, message: 'The token is missing scopes: Notes (read-write).' });
    expect(
      await test({
        active: true,
        workspace_name: 'Acme',
        scope: 'object_configuration:read record_permission:read-write note:read-write',
      }),
    ).toEqual({ ok: true, message: 'Connected to Acme.' });
  });
});
