import {
  ActionInputError,
  definePlugin,
  type Card,
  type PluginContext,
  type Subject,
} from '@comms/plugin-sdk';
import { ApiError, humanize, money, requestJson, shortDate, str } from './http.js';
import { parseBody, threadRef, verifyTimestamped } from './booking.js';

/**
 * Stripe: customer, subscriptions and recent payments, plus payment links from
 * the reply box. A restricted key with read access to Customers, Subscriptions
 * and Charges is enough for the lookup; links and "paid" lines need write
 * access to Products, Prices, Payment Links and Webhook Endpoints.
 */
type Settings = { secretKey?: string; currency?: string; paymentUpdates?: boolean };

const API_VERSION = '2024-06-20';
const HOOK = 'stripe:webhook';
const HOOK_EVENTS = [
  'checkout.session.completed',
  'checkout.session.async_payment_succeeded',
  'checkout.session.async_payment_failed',
];

function key(ctx: PluginContext<Settings>) {
  const k = str(ctx.settings.secretKey);
  if (!k) throw new Error('Add a Stripe secret or restricted key.');
  return k;
}

function get<T>(ctx: PluginContext<Settings>, path: string) {
  return requestJson<T>(ctx.fetch, `https://api.stripe.com/v1${path}`, {
    vendor: 'Stripe',
    headers: { authorization: `Bearer ${key(ctx)}`, 'stripe-version': API_VERSION },
  });
}

function send<T>(
  ctx: PluginContext<Settings>,
  method: 'POST' | 'DELETE',
  path: string,
  form: Record<string, string> = {},
) {
  return requestJson<T>(ctx.fetch, `https://api.stripe.com/v1${path}`, {
    vendor: 'Stripe',
    method,
    headers: {
      authorization: `Bearer ${key(ctx)}`,
      'stripe-version': API_VERSION,
      'content-type': 'application/x-www-form-urlencoded',
    },
    ...(method === 'POST' ? { body: new URLSearchParams(form).toString() } : {}),
  });
}

/** Currencies Stripe counts in whole units, and in thousandths. */
const ZERO_DECIMAL = new Set(
  'bif clp djf gnf jpy kmf krw mga pyg rwf vnd vuv xaf xof xpf'.split(' '),
);
const THREE_DECIMAL = new Set('bhd jod kwd omr tnd'.split(' '));
const unitsPer = (currency: string) =>
  ZERO_DECIMAL.has(currency) ? 1 : THREE_DECIMAL.has(currency) ? 1000 : 100;

/** "120", "$1,250.50" → Stripe's smallest unit. Throws on anything ambiguous. */
export function stripeAmount(raw: unknown, currency: string): number {
  const text = str(raw)
    .replace(/^[^\d.-]+/, '')
    .replace(/,(?=\d{3}(\D|$))/g, '');
  if (!/^\d+(\.\d+)?$/.test(text))
    throw new ActionInputError('Enter an amount, like 120 or 49.50.');
  const units = Math.round(Number(text) * unitsPer(currency));
  if (units <= 0) throw new ActionInputError('The amount has to be more than zero.');
  // Stripe only takes three-decimal currencies rounded to the nearest ten.
  return THREE_DECIMAL.has(currency) ? Math.round(units / 10) * 10 : units;
}

const stripeMoney = (units: number, currency: string) =>
  money(units / unitsPer(currency.toLowerCase()), currency);

interface CheckoutSession {
  id: string;
  livemode: boolean;
  amount_total: number | null;
  currency: string | null;
  payment_status: string;
  payment_intent: string | null;
  metadata: Record<string, string> | null;
  customer_details: { name?: string | null; email?: string | null; phone?: string | null } | null;
}

async function removeHook(ctx: PluginContext<Settings>, id: string) {
  await send(ctx, 'DELETE', `/webhook_endpoints/${id}`).catch((err) => {
    if (!(err instanceof ApiError && err.status === 404)) throw err;
  });
}

/** Stripe Search Query Language: quoted values joined with OR. */
export function stripeCustomerQuery(subject: Subject): string | null {
  const esc = (v: string) => v.replace(/'/g, "\\'");
  const terms = [
    ...subject.emails.map((e) => `email:'${esc(e)}'`),
    ...subject.phones.map((p) => `phone:'${esc(p)}'`),
  ].slice(0, 10);
  return terms.length ? terms.join(' OR ') : null;
}

interface StripeCustomer {
  id: string;
  name: string | null;
  email: string | null;
  created: number;
  delinquent: boolean | null;
  balance: number;
  currency: string | null;
  livemode: boolean;
}
interface StripeSubscription {
  id: string;
  status: string;
  current_period_end: number;
  cancel_at_period_end: boolean;
  items: {
    data: {
      price: {
        nickname: string | null;
        unit_amount: number | null;
        currency: string;
        recurring: { interval: string } | null;
        product: string;
      };
    }[];
  };
}
interface StripeCharge {
  id: string;
  amount: number;
  currency: string;
  created: number;
  status: string;
  refunded: boolean;
  description: string | null;
  payment_intent: string | null;
}

function subTone(status: string) {
  if (status === 'active' || status === 'trialing') return 'success' as const;
  if (status === 'past_due' || status === 'unpaid' || status === 'incomplete')
    return 'danger' as const;
  return 'neutral' as const;
}

export default definePlugin<Settings>({
  manifest: {
    id: 'stripe',
    name: 'Stripe',
    version: '1.1.0',
    description:
      'Subscriptions and payments for the person you’re talking to, and payment links you can text them.',
    author: 'Comms',
    homepage: 'https://docs.stripe.com/api',
    domain: 'stripe.com',
    category: 'payments',
    capabilities: ['lookup', 'actions', 'webhooks'],
    settings: [
      {
        key: 'secretKey',
        label: 'Restricted API key',
        type: 'secret',
        required: true,
        placeholder: 'rk_live_…',
        help: 'Developers → API keys → Create restricted key with read access to Customers, Subscriptions and Charges. For payment links add write access to Products, Prices and Payment Links.',
      },
      {
        key: 'currency',
        label: 'Currency for payment links',
        type: 'text',
        default: 'usd',
        placeholder: 'usd',
      },
      {
        key: 'paymentUpdates',
        label: 'Say in the conversation when a payment link is paid',
        type: 'boolean',
        default: false,
        help: 'Needs write access to Webhook Endpoints on the key.',
      },
    ],
    actions: [
      {
        id: 'payment-link',
        label: 'Create payment link',
        description: 'Create a Stripe link for an amount and put it in your reply.',
        placement: 'composer',
        inputs: [
          { key: 'amount', label: 'Amount', type: 'text', required: true, placeholder: '120.00' },
          {
            key: 'description',
            label: 'What it’s for',
            type: 'text',
            required: true,
            placeholder: 'Deposit',
          },
          {
            key: 'reusable',
            label: 'Can be paid more than once',
            type: 'boolean',
            default: false,
          },
        ],
      },
    ],
  },

  async test(ctx) {
    await get(ctx, '/customers?limit=1');
    const mode = key(ctx).includes('_test_') ? 'test mode' : 'live mode';
    return { ok: true, message: `Connected (${mode}).` };
  },

  async lookup(ctx, subject) {
    const q = stripeCustomerQuery(subject);
    if (!q) return { cards: [] };
    const found = await get<{ data: StripeCustomer[] }>(
      ctx,
      `/customers/search?limit=1&query=${encodeURIComponent(q)}`,
    );
    const c = found.data[0];
    if (!c) return { cards: [] };
    const [subs, charges] = await Promise.all([
      get<{ data: StripeSubscription[] }>(
        ctx,
        `/subscriptions?customer=${c.id}&status=all&limit=5`,
      ),
      get<{ data: StripeCharge[] }>(ctx, `/charges?customer=${c.id}&limit=5`),
    ]);
    const dash = `https://dashboard.stripe.com${c.livemode ? '' : '/test'}`;
    const activeSubs = subs.data.filter(
      (s) => s.status !== 'canceled' && s.status !== 'incomplete_expired',
    );

    const cards: Card[] = [
      {
        title: c.name || c.email || c.id,
        subtitle: `Customer since ${shortDate(c.created)}`,
        url: `${dash}/customers/${c.id}`,
        badge: c.delinquent ? { label: 'Delinquent', tone: 'danger' } : undefined,
        fields: [
          ...(c.email ? [{ label: 'Email', value: c.email }] : []),
          ...(c.balance ? [{ label: 'Balance', value: money(c.balance, c.currency, true) }] : []),
        ],
        itemsTitle: subs.data.length ? 'Subscriptions' : undefined,
        items: subs.data.map((s) => {
          const price = s.items.data[0]?.price;
          const amount =
            price?.unit_amount != null ? money(price.unit_amount, price.currency, true) : '';
          return {
            title: price?.nickname || 'Subscription',
            subtitle:
              s.status === 'canceled'
                ? 'Canceled'
                : `${s.cancel_at_period_end ? 'Ends' : 'Renews'} ${shortDate(s.current_period_end)}`,
            meta: amount && price?.recurring ? `${amount}/${price.recurring.interval}` : amount,
            href: `${dash}/subscriptions/${s.id}`,
            badge: { label: humanize(s.status), tone: subTone(s.status) },
          };
        }),
      },
    ];
    if (charges.data.length) {
      cards.push({
        title: 'Recent payments',
        items: charges.data.map((ch) => ({
          title: money(ch.amount, ch.currency, true),
          subtitle: [shortDate(ch.created), ch.description].filter(Boolean).join(' · '),
          href: ch.payment_intent ? `${dash}/payments/${ch.payment_intent}` : undefined,
          badge: ch.refunded
            ? { label: 'Refunded', tone: 'warning' }
            : {
                label: humanize(ch.status),
                tone:
                  ch.status === 'succeeded'
                    ? 'success'
                    : ch.status === 'failed'
                      ? 'danger'
                      : 'neutral',
              },
        })),
      });
    }
    const lastCharge = charges.data[0];
    const summary =
      `Stripe customer since ${shortDate(c.created)}${c.delinquent ? ', currently delinquent' : ''}.` +
      (activeSubs.length
        ? ` Subscriptions: ${activeSubs.map((s) => `${s.items.data[0]?.price.nickname || 'plan'} (${s.status})`).join(', ')}.`
        : ' No active subscription.') +
      (lastCharge
        ? ` Last payment ${money(lastCharge.amount, lastCharge.currency, true)} on ${shortDate(lastCharge.created)}, ${lastCharge.refunded ? 'refunded' : lastCharge.status}.`
        : '');
    return { cards, summary };
  },

  async runAction(ctx, req) {
    const { input } = req;
    const currency = (str(ctx.settings.currency) || 'usd').toLowerCase();
    if (!/^[a-z]{3}$/.test(currency)) {
      throw new Error(`“${currency}” is not a currency code. Fix it in the Stripe app’s settings.`);
    }
    const amount = stripeAmount(input.amount, currency);
    const what = str(input.description).slice(0, 200);
    if (!what) throw new ActionInputError('Say what the payment is for.');
    const ref = await threadRef(ctx, req);
    const reusable = input.reusable === true || input.reusable === 'true';
    const price = await send<{ id: string }>(ctx, 'POST', '/prices', {
      currency,
      unit_amount: String(amount),
      'product_data[name]': what,
    });
    const link = await send<{ url: string }>(ctx, 'POST', '/payment_links', {
      'line_items[0][price]': price.id,
      'line_items[0][quantity]': '1',
      // Copied by Stripe onto the checkout, which is how the payment finds its way back.
      ...(ref ? { 'metadata[comms_ref]': ref } : {}),
      'metadata[comms_for]': what,
      ...(reusable ? {} : { 'restrictions[completed_sessions][limit]': '1' }),
    });
    return {
      insertText: link.url,
      toast: `Link for ${stripeMoney(amount, currency)} added to your reply.`,
    };
  },

  webhooks: {
    enabled: (ctx) => ctx.settings.paymentUpdates === true,
    async connect(ctx, { url }) {
      const old = await get<{ data: { id: string; url: string }[] }>(
        ctx,
        '/webhook_endpoints?limit=100',
      );
      const previous = await ctx.storage.get<string>(HOOK);
      const stale = new Set(old.data.filter((w) => w.url === url).map((w) => w.id));
      if (previous) stale.add(previous);
      for (const id of stale) await removeHook(ctx, id);
      const made = await send<{ id: string; secret: string }>(ctx, 'POST', '/webhook_endpoints', {
        url,
        api_version: API_VERSION,
        description: 'Comms: payment link updates',
        ...Object.fromEntries(HOOK_EVENTS.map((e, i) => [`enabled_events[${i}]`, e])),
      });
      await ctx.storage.set(HOOK, made.id);
      return { signingSecret: made.secret };
    },
    async disconnect(ctx) {
      const id = await ctx.storage.get<string>(HOOK);
      if (id) await removeHook(ctx, id);
      await ctx.storage.delete(HOOK);
    },
    verify: (_ctx, req, secret) =>
      verifyTimestamped(secret, req.body, req.headers['stripe-signature']),
    handle(_ctx, req) {
      const event = parseBody<{ type: string; data: { object: CheckoutSession } }>(req.body);
      const s = event.data?.object;
      // Only checkouts that started from a Comms link; the rest of the
      // account's sales are nobody's conversation.
      if (!HOOK_EVENTS.includes(event.type) || !s?.metadata?.comms_ref) return [];
      const failed = event.type === 'checkout.session.async_payment_failed';
      const who = str(s.customer_details?.name) || str(s.customer_details?.email) || 'Customer';
      const amount = stripeMoney(s.amount_total ?? 0, s.currency ?? 'usd');
      const what = str(s.metadata.comms_for);
      const purpose = what ? ` for ${what}` : '';
      const pending = !failed && s.payment_status === 'unpaid';
      return [
        {
          // "completed" and "async_payment_succeeded" can both report the same
          // money; whichever says paid first wins.
          dedupeKey: `checkout:${s.id}:${failed ? 'failed' : pending ? 'pending' : 'paid'}`,
          key: s.id,
          ref: s.metadata.comms_ref,
          text: failed
            ? `${who}’s payment of ${amount}${purpose} didn’t go through (Stripe)`
            : pending
              ? `${who} is paying ${amount}${purpose} by bank; it hasn’t cleared yet (Stripe)`
              : `${who} paid ${amount}${purpose} (Stripe)`,
        },
      ];
    },
  },
});
