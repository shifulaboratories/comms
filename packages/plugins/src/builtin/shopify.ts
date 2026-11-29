import { definePlugin, type Card, type PluginContext, type Subject } from '@comms/plugin-sdk';
import { humanize, money, requestJson, shortDate, str } from './http.js';

/**
 * Shopify: the customer and their recent orders, found by email or phone.
 * Uses a custom-app Admin API access token (Settings → Apps and sales
 * channels → Develop apps), scopes read_customers + read_orders.
 */
const API_VERSION = '2024-10';

type Settings = { shopDomain?: string; accessToken?: string };

function shopHost(raw: string | undefined): string {
  const s = str(raw)
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '')
    .toLowerCase();
  if (!s) throw new Error('Add your store domain (e.g. acme.myshopify.com).');
  return s.includes('.') ? s : `${s}.myshopify.com`;
}

async function gql<T>(
  ctx: PluginContext<Settings>,
  query: string,
  variables: Record<string, unknown>,
) {
  const token = str(ctx.settings.accessToken);
  if (!token) throw new Error('Add an Admin API access token.');
  const res = await requestJson<{ data?: T; errors?: { message: string }[] }>(
    ctx.fetch,
    `https://${shopHost(ctx.settings.shopDomain)}/admin/api/${API_VERSION}/graphql.json`,
    {
      vendor: 'Shopify',
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-shopify-access-token': token },
      body: JSON.stringify({ query, variables }),
    },
  );
  if (res.errors?.length) throw new Error(`Shopify: ${res.errors[0]!.message}`);
  return res.data as T;
}

/** Shopify search syntax: quote values, OR them together. */
export function shopifyCustomerQuery(subject: Subject): string | null {
  const terms = [
    ...subject.emails.map((e) => `email:"${e.replace(/"/g, '')}"`),
    ...subject.phones.map((p) => `phone:"${p.replace(/"/g, '')}"`),
  ];
  return terms.length ? terms.join(' OR ') : null;
}

const CUSTOMER_QUERY = /* GraphQL */ `
  query CommsCustomer($q: String!) {
    customers(first: 1, query: $q) {
      nodes {
        id
        legacyResourceId
        displayName
        email
        phone
        numberOfOrders
        amountSpent {
          amount
          currencyCode
        }
        createdAt
        tags
        note
        orders(first: 5, sortKey: CREATED_AT, reverse: true) {
          nodes {
            legacyResourceId
            name
            createdAt
            displayFinancialStatus
            displayFulfillmentStatus
            totalPriceSet {
              shopMoney {
                amount
                currencyCode
              }
            }
          }
        }
      }
    }
  }
`;

interface ShopifyCustomer {
  legacyResourceId: string;
  displayName: string;
  email: string | null;
  phone: string | null;
  numberOfOrders: string | number;
  amountSpent: { amount: string; currencyCode: string } | null;
  createdAt: string;
  tags: string[];
  note: string | null;
  orders: {
    nodes: {
      legacyResourceId: string;
      name: string;
      createdAt: string;
      displayFinancialStatus: string | null;
      displayFulfillmentStatus: string | null;
      totalPriceSet: { shopMoney: { amount: string; currencyCode: string } };
    }[];
  };
}

function fulfillmentTone(s: string | null) {
  if (s === 'FULFILLED') return 'success' as const;
  if (s === 'UNFULFILLED' || s === 'ON_HOLD') return 'warning' as const;
  return 'neutral' as const;
}

export default definePlugin<Settings>({
  manifest: {
    id: 'shopify',
    name: 'Shopify',
    version: '1.0.0',
    description: 'See the customer’s orders, spend and fulfilment status next to the conversation.',
    author: 'Comms',
    homepage: 'https://shopify.dev/docs/api/admin-graphql',
    domain: 'shopify.com',
    category: 'commerce',
    capabilities: ['lookup'],
    settings: [
      {
        key: 'shopDomain',
        label: 'Store domain',
        type: 'text',
        required: true,
        placeholder: 'acme.myshopify.com',
      },
      {
        key: 'accessToken',
        label: 'Admin API access token',
        type: 'secret',
        required: true,
        placeholder: 'shpat_…',
        help: 'Shopify admin → Settings → Apps → Develop apps. Scopes: read_customers, read_orders.',
      },
    ],
  },

  async test(ctx) {
    const data = await gql<{ shop: { name: string } }>(ctx, '{ shop { name } }', {});
    return { ok: true, message: `Connected to ${data.shop.name}.` };
  },

  async lookup(ctx, subject) {
    const q = shopifyCustomerQuery(subject);
    if (!q) return { cards: [] };
    const data = await gql<{ customers: { nodes: ShopifyCustomer[] } }>(ctx, CUSTOMER_QUERY, { q });
    const c = data.customers.nodes[0];
    if (!c) return { cards: [] };
    const host = shopHost(ctx.settings.shopDomain);
    const orders = c.orders.nodes;
    const spent = c.amountSpent ? money(c.amountSpent.amount, c.amountSpent.currencyCode) : '—';
    const card: Card = {
      title: c.displayName || c.email || 'Shopify customer',
      subtitle: `Customer since ${shortDate(c.createdAt)}`,
      url: `https://${host}/admin/customers/${c.legacyResourceId}`,
      fields: [
        { label: 'Orders', value: String(c.numberOfOrders) },
        { label: 'Total spent', value: spent },
        ...(c.tags.length ? [{ label: 'Tags', value: c.tags.join(', ') }] : []),
        ...(c.note ? [{ label: 'Note', value: c.note }] : []),
      ],
      itemsTitle: orders.length ? 'Recent orders' : undefined,
      items: orders.map((o) => ({
        title: o.name,
        subtitle: [shortDate(o.createdAt), humanize(o.displayFinancialStatus)]
          .filter(Boolean)
          .join(' · '),
        meta: money(o.totalPriceSet.shopMoney.amount, o.totalPriceSet.shopMoney.currencyCode),
        href: `https://${host}/admin/orders/${o.legacyResourceId}`,
        badge: o.displayFulfillmentStatus
          ? {
              label: humanize(o.displayFulfillmentStatus),
              tone: fulfillmentTone(o.displayFulfillmentStatus),
            }
          : undefined,
      })),
    };
    const last = orders[0];
    const summary =
      `Shopify customer since ${shortDate(c.createdAt)}: ${c.numberOfOrders} orders, ${spent} spent.` +
      (last
        ? ` Latest order ${last.name} on ${shortDate(last.createdAt)}, ${humanize(last.displayFinancialStatus)}, ${humanize(last.displayFulfillmentStatus) || 'no fulfilment status'}.`
        : '');
    return { cards: [card], summary };
  },
});
