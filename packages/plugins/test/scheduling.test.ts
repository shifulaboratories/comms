import { createVerify, generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  memoryStorage,
  signPayload,
  type ActionRequest,
  type CommsPlugin,
  type PluginContext,
} from '@comms/plugin-sdk';
import { formatWhen, hmac, reminderFor, verifyTimestamped } from '../src/builtin/booking';
import calendly from '../src/builtin/calendly';
import calcom from '../src/builtin/calcom';
import google, { intersectSpans, mergeSpans } from '../src/builtin/google-calendar';
import shopify, { orderUpdates } from '../src/builtin/shopify';
import stripe, { stripeAmount } from '../src/builtin/stripe';

type Call = { method: string; url: string; headers: Record<string, string>; body: string };
type Route = [
  method: string,
  url: RegExp,
  reply: unknown | ((c: Call) => unknown),
  status?: number,
];

function stub(routes: Route[]) {
  const calls: Call[] = [];
  const f = (async (url: RequestInfo | URL, init?: RequestInit) => {
    const call = {
      method: init?.method ?? 'GET',
      url: String(url),
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body: init?.body == null ? '' : String(init.body),
    };
    calls.push(call);
    const hit = routes.find(([m, re]) => m === call.method && re.test(call.url));
    if (!hit)
      return new Response(`{"message":"no stub: ${call.method} ${call.url}"}`, { status: 404 });
    const reply = typeof hit[2] === 'function' ? hit[2](call) : hit[2];
    return new Response(hit[3] === 204 ? null : JSON.stringify(reply), { status: hit[3] ?? 200 });
  }) as typeof fetch;
  return { f, calls };
}

const ctx = (settings: Record<string, unknown>, f: typeof fetch = fetch): PluginContext => ({
  settings: settings as PluginContext['settings'],
  fetch: f,
  storage: memoryStorage(),
  appUrl: null,
  log: { info() {}, warn() {}, error() {} },
});

const act = (actionId: string, input: ActionRequest['input'] = {}): ActionRequest => ({
  actionId,
  input,
  conversationId: 'conv_1',
  user: { id: 'user_1', name: 'Grace', email: 'grace@acme.com' },
  subject: {
    contactId: 'c1',
    name: 'Ada',
    company: null,
    emails: ['ada@example.com'],
    phones: ['+15551234567'],
  },
});

const handle = (p: CommsPlugin<never>, c: PluginContext, body: unknown, headers = {}) =>
  p.webhooks!.handle(c as never, { headers, body: JSON.stringify(body) });

describe('shared booking pieces', () => {
  it('writes times in the customer’s zone and survives a bad one', () => {
    expect(formatWhen('2026-12-30T20:00:00Z', 'America/New_York')).toBe(
      'Wed, Dec 30 at 3:00 PM EST',
    );
    expect(formatWhen('2026-12-30T20:00:00Z', 'Not/AZone')).toBe('Wed, Dec 30 at 8:00 PM UTC');
  });

  it('makes a reminder only when an admin picked a time', () => {
    const b = { event: 'Intro $& call', startsAt: '2026-12-30T20:00:00Z', link: 'https://z.us/1' };
    expect(reminderFor({}, b)).toBeNull();
    expect(reminderFor({ remindBefore: 'off' }, b)).toBeNull();
    const r = reminderFor({ remindBefore: '60', reminderText: '{event}, {when}: {link}' }, b);
    expect(r).toEqual({
      at: '2026-12-30T19:00:00.000Z',
      text: 'Intro $& call, Wed, Dec 30 at 8:00 PM UTC: https://z.us/1',
      expiresAt: '2026-12-30T20:00:00.000Z',
    });
  });

  it('checks t=/v1= signatures, their age, and an empty secret', async () => {
    const now = Date.now();
    const good = await signPayload('s3cret', '{"a":1}', Math.floor(now / 1000));
    expect(verifyTimestamped('s3cret', '{"a":1}', good)).toBe(true);
    expect(verifyTimestamped('s3cret', '{"a":2}', good)).toBe(false);
    expect(verifyTimestamped('other', '{"a":1}', good)).toBe(false);
    expect(verifyTimestamped('s3cret', '{"a":1}', good, 300, now + 400_000)).toBe(false);
    expect(verifyTimestamped('', '{"a":1}', good)).toBe(false);
    expect(verifyTimestamped('s3cret', '{"a":1}', undefined)).toBe(false);
  });
});

describe('calendly', () => {
  const user = {
    resource: {
      uri: 'https://api.calendly.com/users/U',
      name: 'Grace',
      scheduling_url: 'https://calendly.com/grace',
      current_organization: 'https://api.calendly.com/organizations/O',
    },
  };
  const types = {
    collection: [
      {
        uri: 'https://api.calendly.com/event_types/1',
        name: 'Intro call',
        scheduling_url: 'https://calendly.com/grace/intro',
      },
      {
        uri: 'https://api.calendly.com/event_types/2',
        name: 'Fitting',
        scheduling_url: 'https://calendly.com/grace/fitting',
      },
    ],
  };
  const booked = (over: object = {}) => ({
    event: 'invitee.created',
    created_at: '2026-12-22T00:00:00Z',
    payload: {
      uri: 'https://api.calendly.com/scheduled_events/E/invitees/I',
      email: 'Ada@Example.com',
      name: 'Ada',
      timezone: 'America/New_York',
      tracking: { utm_content: 'ref123' },
      questions_and_answers: [
        { question: 'Phone', answer: '+1 555-123-4567' },
        { question: 'Budget', answer: '5000' },
      ],
      scheduled_event: { name: 'Fitting', start_time: '2026-12-30T20:00:00Z' },
      ...over,
    },
  });

  it('inserts the link with a token that leads back to the conversation', async () => {
    const c = ctx({ token: 't', link: 'calendly.com/grace/intro' });
    const url = new URL((await calendly.runAction!(c, act('booking-link'))).insertText!);
    expect(url.origin + url.pathname).toBe('https://calendly.com/grace/intro');
    const ref = url.searchParams.get('utm_content')!;
    expect(url.href).not.toContain('conv_1');
    expect(await c.storage.get(`ref:${ref}`)).toEqual({
      conversationId: 'conv_1',
      userId: 'user_1',
    });
  });

  it('finds an event type by name and can make a one-booking link', async () => {
    const { f, calls } = stub([
      ['GET', /users\/me/, user],
      ['GET', /event_types/, types],
      ['POST', /scheduling_links/, { resource: { booking_url: 'https://calendly.com/d/abc' } }],
    ]);
    const c = ctx({ token: 't' }, f);
    const r = await calendly.runAction!(c, act('booking-link', { event: 'fit', singleUse: true }));
    expect(r.insertText).toMatch(/^https:\/\/calendly\.com\/d\/abc\?/);
    expect(JSON.parse(calls.at(-1)!.body).owner).toBe('https://api.calendly.com/event_types/2');
    await expect(calendly.runAction!(c, act('booking-link', { event: 'nope' }))).rejects.toThrow(
      /You have: Intro call, Fitting/,
    );
  });

  it('replaces its old subscription and signs with the secret it was given', async () => {
    const { f, calls } = stub([
      ['GET', /users\/me/, user],
      [
        'GET',
        /webhook_subscriptions\?/,
        {
          collection: [
            {
              uri: 'https://api.calendly.com/webhook_subscriptions/old',
              callback_url: 'https://c.test/hook',
            },
            {
              uri: 'https://api.calendly.com/webhook_subscriptions/theirs',
              callback_url: 'https://other.test',
            },
          ],
        },
      ],
      ['DELETE', /webhook_subscriptions\/old$/, null, 204],
      [
        'POST',
        /webhook_subscriptions$/,
        { resource: { uri: 'https://api.calendly.com/webhook_subscriptions/new' } },
      ],
    ]);
    await calendly.webhooks!.connect(ctx({ token: 't' }, f), {
      url: 'https://c.test/hook',
      secret: 'k',
    });
    expect(calls.filter((c) => c.method === 'DELETE')).toHaveLength(1);
    expect(JSON.parse(calls.at(-1)!.body)).toMatchObject({
      url: 'https://c.test/hook',
      scope: 'user',
      signing_key: 'k',
      user: user.resource.uri,
      events: ['invitee.created', 'invitee.canceled'],
    });
  });

  it('tells bookings, reschedules and cancellations apart', async () => {
    const c = ctx({ remindBefore: '60' });
    const [b] = await handle(calendly, c, booked());
    expect(b).toMatchObject({
      ref: 'ref123',
      emails: ['ada@example.com'],
      phones: ['+1 555-123-4567'],
      text: 'Ada booked Fitting for Wed, Dec 30 at 3:00 PM EST (Calendly)',
      reminder: { at: '2026-12-30T19:00:00.000Z' },
    });
    const [m] = await handle(calendly, c, booked({ uri: 'I2', old_invitee: 'I1' }));
    expect(m).toMatchObject({ key: 'I2', previousKey: 'I1' });
    expect(m!.text).toMatch(/rescheduled/);
    const [half] = await handle(calendly, c, {
      ...booked({ rescheduled: true }),
      event: 'invitee.canceled',
    });
    expect(half!.text).toBeUndefined();
    expect(half!.reminder).toBeNull();
    const [x] = await handle(calendly, c, {
      ...booked({ cancellation: { reason: 'Sick' } }),
      event: 'invitee.canceled',
    });
    expect(x!.text).toMatch(/was cancelled: Sick/);
  });
});

describe('cal.com', () => {
  const event = (triggerEvent: string, over: object = {}) => ({
    triggerEvent,
    createdAt: '2026-12-22T00:00:00Z',
    payload: {
      uid: 'u1',
      eventTitle: 'Fitting',
      startTime: '2026-12-30T20:00:00Z',
      attendees: [{ name: 'Ada', email: 'ada@example.com', timeZone: 'America/New_York' }],
      responses: {
        attendeePhoneNumber: { value: '+15551234567' },
        location: { value: { value: 'phone', optionValue: '+15559990000' } },
      },
      metadata: { comms: 'ref9', videoCallUrl: 'https://cal.video/1' },
      ...over,
    },
  });

  it('inserts a link and registers a webhook', async () => {
    const c = ctx({ apiKey: 'cal_x', link: 'https://cal.com/acme/fitting?duration=30' });
    const url = new URL((await calcom.runAction!(c, act('booking-link'))).insertText!);
    expect(url.searchParams.get('duration')).toBe('30');
    expect(url.searchParams.get('metadata[comms]')).toMatch(/^[\w-]{12}$/);

    const { f, calls } = stub([
      ['GET', /\/v2\/webhooks/, { data: [] }],
      ['POST', /\/v2\/webhooks$/, { data: { id: 7 } }],
    ]);
    await calcom.webhooks!.connect(ctx({ apiKey: 'cal_x', apiUrl: 'cal.acme.test/' }, f), {
      url: 'https://c.test/h',
      secret: 'k',
    });
    expect(calls[1]!.url).toBe('https://cal.acme.test/v2/webhooks');
    expect(JSON.parse(calls[1]!.body)).toMatchObject({
      subscriberUrl: 'https://c.test/h',
      secret: 'k',
      active: true,
    });
  });

  it('verifies the signature', () => {
    const body = '{"a":1}';
    const v = (sig: string, secret = 'k') =>
      calcom.webhooks!.verify(ctx({}), { headers: { 'x-cal-signature-256': sig }, body }, secret);
    expect(v(hmac('k', body, 'hex'))).toBe(true);
    expect(v('no-secret-provided')).toBe(false);
    expect(v(hmac('', body, 'hex'), '')).toBe(false);
  });

  it('reads bookings, moves and the ping test', async () => {
    const c = ctx({ remindBefore: '1440', reminderText: '{link}' });
    const [b] = await handle(calcom, c, event('BOOKING_CREATED'));
    expect(b).toMatchObject({
      key: 'u1',
      ref: 'ref9',
      phones: ['+15551234567', '+15559990000'],
      reminder: { text: 'https://cal.video/1' },
    });
    const [m] = await handle(
      calcom,
      c,
      event('BOOKING_RESCHEDULED', { uid: 'u2', rescheduleUid: 'u1' }),
    );
    expect(m).toMatchObject({ key: 'u2', previousKey: 'u1' });
    const [x] = await handle(calcom, c, event('BOOKING_CANCELLED', { cancellationReason: 'Ill' }));
    expect(x).toMatchObject({ reminder: null, text: expect.stringMatching(/cancelled: Ill/) });
    expect(await handle(calcom, c, { triggerEvent: 'PING', payload: {} })).toEqual([]);
  });
});

describe('google calendar', () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const sa = JSON.stringify({
    client_email: 'comms@proj.iam.gserviceaccount.com',
    private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
  });
  const range = {
    from: '2026-12-28T00:00:00Z',
    to: '2026-12-29T00:00:00Z',
    userEmail: 'B@acme.com',
  };
  const at = (h: number) => `2026-12-28T${String(h).padStart(2, '0')}:00:00Z`;
  const iso = (h: number) => `2026-12-28T${String(h).padStart(2, '0')}:00:00.000Z`;
  const google_ = (calendars: Record<string, unknown>) =>
    stub([
      ['POST', /oauth2\.googleapis\.com\/token/, { access_token: 'tok', expires_in: 3600 }],
      ['POST', /freeBusy/, { calendars }],
    ]);
  const two = {
    'a@acme.com': { busy: [{ start: at(9), end: at(11) }] },
    'b@acme.com': { busy: [{ start: at(10), end: at(12) }] },
  };

  it('signs in as the service account and honours each rule', async () => {
    const { f, calls } = google_(two);
    const base = { serviceAccount: sa, calendars: 'a@acme.com, b@acme.com' };
    expect(await google.busy!(ctx({ ...base, rule: 'all' }, f), range)).toEqual([
      { start: iso(9), end: iso(12) },
    ]);
    expect(await google.busy!(ctx({ ...base, rule: 'any' }, f), range)).toEqual([
      { start: iso(10), end: iso(11) },
    ]);
    expect(await google.busy!(ctx({ ...base, rule: 'me' }, f), range)).toEqual([
      { start: iso(10), end: iso(12) },
    ]);
    const tokenCalls = calls.filter((c) => c.url.includes('/token'));
    expect(tokenCalls).toHaveLength(1); // cached
    const [h, p, s] = new URLSearchParams(tokenCalls[0]!.body).get('assertion')!.split('.');
    expect(createVerify('RSA-SHA256').update(`${h}.${p}`).verify(publicKey, s!, 'base64url')).toBe(
      true,
    );
    expect(JSON.parse(Buffer.from(p!, 'base64url').toString()).scope).toMatch(
      /calendar\.freebusy$/,
    );
  });

  it('never takes an unreadable calendar for an empty one', async () => {
    const { f } = google_({ 'a@acme.com': { errors: [{ reason: 'notFound' }], busy: [] } });
    await expect(
      google.busy!(ctx({ serviceAccount: sa, calendars: 'a@acme.com' }, f), range),
    ).rejects.toThrow(/Share that calendar with comms@proj/);
  });

  it('merges and intersects spans', () => {
    expect(
      mergeSpans([
        [5, 6],
        [1, 3],
        [2, 4],
      ]),
    ).toEqual([
      [1, 4],
      [5, 6],
    ]);
    expect(
      intersectSpans(
        [
          [1, 4],
          [6, 9],
        ],
        [[3, 7]],
      ),
    ).toEqual([
      [3, 4],
      [6, 7],
    ]);
    expect(intersectSpans([[1, 2]], [])).toEqual([]);
  });
});

describe('stripe payment links', () => {
  it('reads amounts the way people type them', () => {
    expect(stripeAmount('120', 'usd')).toBe(12000);
    expect(stripeAmount('$1,250.50', 'usd')).toBe(125050);
    expect(stripeAmount('19.99', 'usd')).toBe(1999);
    expect(stripeAmount('500', 'jpy')).toBe(500);
    expect(stripeAmount('1.234', 'kwd')).toBe(1230);
    for (const bad of ['', 'abc', '-5', '0', '1,5', '12 34']) {
      expect(() => stripeAmount(bad, 'usd'), bad).toThrow();
    }
  });

  it('creates a price and a pay-once link', async () => {
    const { f, calls } = stub([
      ['POST', /\/prices$/, { id: 'price_1' }],
      ['POST', /\/payment_links$/, { url: 'https://buy.stripe.com/x' }],
    ]);
    const r = await stripe.runAction!(
      ctx({ secretKey: 'rk', currency: 'EUR' }, f),
      act('payment-link', { amount: '49.5', description: 'Deposit' }),
    );
    expect(r).toEqual({
      insertText: 'https://buy.stripe.com/x',
      toast: 'Link for €49.50 added to your reply.',
    });
    expect(Object.fromEntries(new URLSearchParams(calls[0]!.body))).toEqual({
      currency: 'eur',
      unit_amount: '4950',
      'product_data[name]': 'Deposit',
    });
    const link = Object.fromEntries(new URLSearchParams(calls[1]!.body));
    expect(link).toMatchObject({
      'line_items[0][price]': 'price_1',
      'restrictions[completed_sessions][limit]': '1',
    });
    expect(link['metadata[comms_ref]']).toMatch(/^[\w-]{12}$/);
  });

  it('keeps Stripe’s own signing secret, and is off by default', async () => {
    expect(stripe.webhooks!.enabled!(ctx({}))).toBe(false);
    const { f, calls } = stub([
      ['GET', /webhook_endpoints/, { data: [] }],
      ['POST', /webhook_endpoints/, { id: 'we_1', secret: 'whsec_1' }],
    ]);
    expect(
      await stripe.webhooks!.connect(ctx({ secretKey: 'rk' }, f), {
        url: 'https://c.test/h',
        secret: 'ours',
      }),
    ).toEqual({ signingSecret: 'whsec_1' });
    expect(new URLSearchParams(calls[1]!.body).get('enabled_events[0]')).toBe(
      'checkout.session.completed',
    );
  });

  it('says paid once, says pending for bank debits, ignores other sales', async () => {
    const ev = (
      type: string,
      payment_status: string,
      metadata: object | null = { comms_ref: 'r', comms_for: 'Deposit' },
    ) => ({
      type,
      data: {
        object: {
          id: 'cs_1',
          amount_total: 4950,
          currency: 'eur',
          payment_status,
          metadata,
          customer_details: { name: 'Ada' },
        },
      },
    });
    const c = ctx({});
    const [paid] = await handle(stripe, c, ev('checkout.session.completed', 'paid'));
    expect(paid!.text).toBe('Ada paid €49.50 for Deposit (Stripe)');
    const [pending] = await handle(stripe, c, ev('checkout.session.completed', 'unpaid'));
    expect(pending!.text).toMatch(/hasn’t cleared/);
    const [cleared] = await handle(
      stripe,
      c,
      ev('checkout.session.async_payment_succeeded', 'paid'),
    );
    expect(cleared!.dedupeKey).toBe(paid!.dedupeKey);
    expect(cleared!.dedupeKey).not.toBe(pending!.dedupeKey);
    const [failed] = await handle(stripe, c, ev('checkout.session.async_payment_failed', 'unpaid'));
    expect(failed!.text).toMatch(/didn’t go through/);
    expect(await handle(stripe, c, ev('checkout.session.completed', 'paid', {}))).toEqual([]);
  });
});

describe('shopify actions and orders', () => {
  const shop = { shopDomain: 'acme', accessToken: 'shpat' };
  const variant = (id: string, displayName: string, sku: string | null) => ({
    id,
    displayName,
    sku,
  });
  /** One GraphQL endpoint, answered by the operation in the query. */
  const gql = (answers: Record<string, unknown>) =>
    stub([
      [
        'POST',
        /graphql\.json$/,
        (c: Call) => {
          const q = JSON.parse(c.body).query as string;
          const k = Object.keys(answers).find((a) => q.includes(a));
          return k ? { data: answers[k] } : { errors: [{ message: `no stub: ${q}` }] };
        },
      ],
    ]);
  const vars = (calls: Call[], op: string) =>
    JSON.parse(calls.find((c) => c.body.includes(op))!.body).variables;
  const created = {
    draftOrderCreate: {
      userErrors: [],
      draftOrder: {
        name: '#D1',
        invoiceUrl: 'https://acme/inv',
        totalPriceSet: { shopMoney: { amount: '24.0', currencyCode: 'USD' } },
      },
    },
  };

  it('trades client credentials for a token once', async () => {
    const { f, calls } = stub([
      ['POST', /oauth\/access_token/, { access_token: 'day', expires_in: 86399 }],
      ['POST', /graphql/, { data: { shop: { name: 'Acme' } } }],
    ]);
    const c = ctx({ shopDomain: 'acme', clientId: 'id', clientSecret: 'sec' }, f);
    expect(await shopify.test!(c)).toEqual({ ok: true, message: 'Connected to Acme.' });
    await shopify.test!(c);
    expect(calls.map((x) => x.url.split('/').pop())).toEqual([
      'access_token',
      'graphql.json',
      'graphql.json',
    ]);
    expect(calls[2]!.headers['x-shopify-access-token']).toBe('day');
  });

  it('builds a cart for the known customer', async () => {
    const { f, calls } = gql({
      CommsVariants: {
        bySku: { nodes: [] },
        byName: {
          nodes: [{ variants: { nodes: [variant('v1', 'Blue mug - Default Title', 'MUG')] } }],
        },
      },
      'customers(first': { customers: { nodes: [{ id: 'cust1' }] } },
      draftOrderCreate: created,
    });
    const r = await shopify.runAction!(
      ctx(shop, f),
      act('draft-order', { item: 'blue mug', quantity: 2 }),
    );
    expect(r).toEqual({
      insertText: 'https://acme/inv',
      toast: 'Cart #D1 for $24.00 added to your reply.',
    });
    expect(vars(calls, 'draftOrderCreate').input).toMatchObject({
      lineItems: [{ variantId: 'v1', quantity: 2 }],
      purchasingEntity: { customerId: 'cust1' },
      customAttributes: [{ key: '_comms_ref', value: expect.any(String) }],
    });
  });

  it('asks rather than guesses between products', async () => {
    const { f } = gql({
      CommsVariants: {
        bySku: { nodes: [] },
        byName: {
          nodes: [
            {
              variants: {
                nodes: [variant('v1', 'Mug - Blue', 'B'), variant('v2', 'Mug - Red', 'R')],
              },
            },
          ],
        },
      },
    });
    await expect(
      shopify.runAction!(ctx(shop, f), act('draft-order', { item: 'mug' })),
    ).rejects.toThrow(/Mug - Blue \(B\), Mug - Red \(R\)/);
  });

  it('sells a custom item at a typed price', async () => {
    const { f, calls } = gql({
      currencyCode: { shop: { currencyCode: 'USD' } },
      'customers(first': { customers: { nodes: [] } },
      'mutation CommsCart': created,
    });
    // "currencyCode" is in the cart mutation too, so match that one first.
    const f2 = (async (u: RequestInfo | URL, i?: RequestInit) =>
      String(i?.body).includes('mutation CommsCart')
        ? (calls.push({ method: 'POST', url: String(u), headers: {}, body: String(i!.body) }),
          Response.json({ data: created }))
        : f(u, i)) as typeof fetch;
    await shopify.runAction!(ctx(shop, f2), act('draft-order', { item: 'Repair', price: '$24' }));
    expect(vars(calls, 'CommsCart').input).toMatchObject({
      lineItems: [
        {
          title: 'Repair',
          quantity: 1,
          originalUnitPriceWithCurrency: { amount: '24', currencyCode: 'USD' },
        },
      ],
      email: 'ada@example.com',
    });
  });

  it('makes percentage and amount codes', async () => {
    const { f, calls } = gql({
      CommsDiscount: { discountCodeBasicCreate: { userErrors: [] } },
      currencyCode: { shop: { currencyCode: 'USD' } },
    });
    const r = await shopify.runAction!(ctx(shop, f), act('discount-code', { value: '10%' }));
    const { input } = vars(calls, 'CommsDiscount');
    expect(input).toMatchObject({
      customerGets: { value: { percentage: 0.1 } },
      usageLimit: 1,
      context: { all: 'ALL' },
    });
    expect(r.insertText).toBe(`Here’s a code for 10% off: ${input.code}`);
    for (const bad of ['0%', '150%', 'free', '0']) {
      await expect(
        shopify.runAction!(ctx(shop, f), act('discount-code', { value: bad })),
        bad,
      ).rejects.toThrow();
    }
    expect(
      (await shopify.runAction!(ctx(shop, f), act('discount-code', { value: '5' }))).insertText,
    ).toMatch(/\$5\.00 off/);
  });

  it('subscribes to each order topic, and needs the client secret to', async () => {
    let n = 0;
    const { f, calls } = stub([
      [
        'POST',
        /graphql/,
        (c: Call) =>
          c.body.includes('webhookSubscriptions(')
            ? {
                data: {
                  webhookSubscriptions: {
                    nodes: [
                      { id: 'stale', uri: 'https://c.test/h' },
                      { id: 'theirs', uri: 'https://x.test' },
                    ],
                  },
                },
              }
            : c.body.includes('Delete')
              ? { data: { webhookSubscriptionDelete: { userErrors: [] } } }
              : {
                  data: {
                    webhookSubscriptionCreate: {
                      webhookSubscription: { id: `w${n++}` },
                      userErrors: [],
                    },
                  },
                },
      ],
    ]);
    const opts = { url: 'https://c.test/h', secret: 'x' };
    await expect(shopify.webhooks!.connect(ctx(shop, f), opts)).rejects.toThrow(/client secret/);
    await shopify.webhooks!.connect(ctx({ ...shop, clientSecret: 's' }, f), opts);
    expect(n).toBe(4);
    expect(
      calls.filter((c) => c.body.includes('Delete')).map((c) => JSON.parse(c.body).variables.id),
    ).toEqual(['stale']);
  });

  it('verifies with the client secret', () => {
    const v = (sig: string, clientSecret?: string) =>
      shopify.webhooks!.verify(
        ctx({ clientSecret }),
        { headers: { 'x-shopify-hmac-sha256': sig }, body: '{}' },
        'ignored',
      );
    expect(v(hmac('s', '{}', 'base64'), 's')).toBe(true);
    expect(v(hmac('x', '{}', 'base64'), 's')).toBe(false);
    expect(v(hmac('', '{}', 'base64'))).toBe(false);
  });

  it('writes a line per order event', () => {
    const order = {
      id: 9,
      name: '#1042',
      total_price: '40.00',
      currency: 'USD',
      customer: { first_name: 'Ada', last_name: 'L', email: 'ADA@example.com' },
      shipping_address: { phone: '+15551234567' },
      note_attributes: [{ name: '_comms_ref', value: 'r1' }],
    };
    expect(orderUpdates('orders/create', order)[0]).toMatchObject({
      key: 'order:9',
      ref: 'r1',
      emails: ['ada@example.com'],
      phones: ['+15551234567'],
      text: 'Ada L placed order #1042 for $40.00 (Shopify)',
    });
    expect(
      orderUpdates('orders/fulfilled', {
        ...order,
        fulfillments: [{ tracking_company: 'UPS', tracking_url: 'https://ups.test/1' }],
      })[0]!.text,
    ).toBe('Order #1042 shipped with UPS: https://ups.test/1 (Shopify)');
    expect(
      orderUpdates('orders/cancelled', { ...order, cancel_reason: 'customer' })[0]!.text,
    ).toMatch(/cancelled \(customer\)/);
    expect(
      orderUpdates('refunds/create', {
        id: 5,
        order_id: 9,
        transactions: [{ kind: 'refund', status: 'success', amount: '15.5', currency: 'USD' }],
      })[0],
    ).toMatchObject({ key: 'order:9', text: '$15.50 was refunded (Shopify)' });
    expect(orderUpdates('refunds/create', { id: 5, order_id: 9, transactions: [] })).toEqual([]);
  });
});
