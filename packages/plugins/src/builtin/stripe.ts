import { definePlugin, type Card, type PluginContext, type Subject } from '@comms/plugin-sdk';
import { humanize, money, requestJson, shortDate, str } from './http.js';

/**
 * Stripe: customer, subscriptions and recent payments. A restricted key with
 * read access to Customers, Subscriptions and Charges is enough.
 */
type Settings = { secretKey?: string };

function key(ctx: PluginContext<Settings>) {
  const k = str(ctx.settings.secretKey);
  if (!k) throw new Error('Add a Stripe secret or restricted key.');
  return k;
}

function get<T>(ctx: PluginContext<Settings>, path: string) {
  return requestJson<T>(ctx.fetch, `https://api.stripe.com/v1${path}`, {
    vendor: 'Stripe',
    headers: { authorization: `Bearer ${key(ctx)}`, 'stripe-version': '2024-06-20' },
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
    version: '1.0.0',
    description: 'Subscriptions, payments and balance for the person you’re talking to.',
    author: 'Comms',
    homepage: 'https://docs.stripe.com/api',
    domain: 'stripe.com',
    category: 'payments',
    capabilities: ['lookup'],
    settings: [
      {
        key: 'secretKey',
        label: 'Restricted API key',
        type: 'secret',
        required: true,
        placeholder: 'rk_live_…',
        help: 'Developers → API keys → Create restricted key with read access to Customers, Subscriptions and Charges.',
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
});
