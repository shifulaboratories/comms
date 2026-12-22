import { describe, it, expect } from 'vitest';
import { memoryStorage, type PluginContext, type Subject } from '@comms/plugin-sdk';
import shopify, { shopifyCustomerQuery } from '../src/builtin/shopify';
import stripe, { stripeCustomerQuery } from '../src/builtin/stripe';
import hubspot, { hubspotFilterGroups } from '../src/builtin/hubspot';
import salesforce, { soslEscape, soqlString } from '../src/builtin/salesforce';
import pipedrive from '../src/builtin/pipedrive';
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

describe('built-in manifests', () => {
  it('are valid, with unique ids', () => {
    const ids = BUILTIN_PLUGINS.map((p) => p.manifest.id);
    expect(ids).toEqual([
      'shopify',
      'stripe',
      'hubspot',
      'salesforce',
      'pipedrive',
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

  it('creates a contact when missing, then logs a note associated to it', async () => {
    const { f, calls } = stubFetch([
      [/account-info/, { portalId: 777 }],
      [/contacts\/search/, { results: [] }],
      [/objects\/contacts$/, { id: '202', properties: {} }],
      [/objects\/notes$/, { id: 'n1' }],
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

    await hubspot.crm!.logConversation!(c, '202', {
      conversationId: 'conv_1',
      number: 12,
      subject: 'Ada',
      status: 'closed',
      url: 'https://comms.test/inbox/conv_1',
      startedAt: '2026-11-29T10:00:00Z',
      endedAt: '2026-11-29T10:05:00Z',
      messages: [
        {
          at: '2026-11-29T10:00:00Z',
          direction: 'inbound',
          author: 'Ada',
          text: 'Where is my order?',
        },
      ],
    });
    const note = JSON.parse(calls.find((x) => x.url.endsWith('/objects/notes'))!.body!);
    expect(note.associations[0]).toEqual({
      to: { id: '202' },
      types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 202 }],
    });
    expect(note.properties.hs_note_body).toContain('Where is my order?');
    expect(note.properties.hs_note_body).toContain('#12');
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
    expect(calls.some((c) => c.url.includes('/notes'))).toBe(false);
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
