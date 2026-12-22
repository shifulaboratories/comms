import { randomInt } from 'node:crypto';
import {
  ActionInputError,
  definePlugin,
  type ActionRequest,
  type ActionResult,
  type Card,
  type InboundUpdate,
  type PluginContext,
  type Subject,
} from '@comms/plugin-sdk';
import { humanize, money, requestJson, shortDate, str } from './http.js';
import { hmac, parseBody, safeEqual, threadRef } from './booking.js';

/**
 * Shopify: the customer and their recent orders, found by email or phone;
 * order updates in the conversation; carts and discount codes from the reply
 * box.
 *
 * Shopify stopped issuing permanent Admin API tokens for new apps on
 * 2026-01-01. A Dev Dashboard app's client ID and secret work instead (Comms
 * trades them for a day-long token as needed). Tokens from older custom apps
 * keep working.
 */
const API_VERSION = '2026-10';

type Settings = {
  shopDomain?: string;
  clientId?: string;
  clientSecret?: string;
  accessToken?: string;
  orderUpdates?: boolean;
};

const HOOK_TOPICS = ['ORDERS_CREATE', 'ORDERS_FULFILLED', 'ORDERS_CANCELLED', 'REFUNDS_CREATE'];
/** Carried on a cart Comms made, so the order it becomes finds the conversation. */
const REF_ATTRIBUTE = '_comms_ref';

/** Day-long tokens from the client credentials grant. In memory, not in the database. */
const tokens = new Map<string, { token: string; expires: number }>();

async function adminToken(ctx: PluginContext<Settings>): Promise<string> {
  const fixed = str(ctx.settings.accessToken);
  if (fixed) return fixed;
  const id = str(ctx.settings.clientId);
  const clientSecret = str(ctx.settings.clientSecret);
  if (!id || !clientSecret) {
    throw new Error('Add the app’s client ID and client secret (or an older Admin API token).');
  }
  const host = shopHost(ctx.settings.shopDomain);
  const cacheKey = `${host}:${id}:${clientSecret}`;
  const hit = tokens.get(cacheKey);
  if (hit && hit.expires > Date.now()) return hit.token;
  const res = await requestJson<{ access_token: string; expires_in: number }>(
    ctx.fetch,
    `https://${host}/admin/oauth/access_token`,
    {
      vendor: 'Shopify',
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: id,
        client_secret: clientSecret,
      }).toString(),
    },
  );
  tokens.set(cacheKey, {
    token: res.access_token,
    expires: Date.now() + (res.expires_in - 300) * 1000,
  });
  return res.access_token;
}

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
  const token = await adminToken(ctx);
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

type UserErrors = { message: string }[];
function check(errors: UserErrors | undefined) {
  if (errors?.length) throw new Error(`Shopify: ${errors.map((e) => e.message).join(' ')}`);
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
    version: '1.1.0',
    description:
      'The customer’s orders next to the conversation, order updates in it, and carts and discount codes you can text.',
    author: 'Comms',
    homepage: 'https://shopify.dev/docs/api/admin-graphql',
    domain: 'shopify.com',
    category: 'commerce',
    capabilities: ['lookup', 'actions', 'webhooks'],
    settings: [
      {
        key: 'shopDomain',
        label: 'Store domain',
        type: 'text',
        required: true,
        placeholder: 'acme.myshopify.com',
      },
      {
        key: 'clientId',
        label: 'Client ID',
        type: 'text',
        help: 'dev.shopify.com → your app → Settings. Scopes: read_customers, read_orders; add read_products and write_draft_orders for carts, write_discounts for codes.',
      },
      {
        key: 'clientSecret',
        label: 'Client secret',
        type: 'secret',
        help: 'On the same page. Also proves that order updates really come from Shopify.',
      },
      {
        key: 'accessToken',
        label: 'Admin API access token (older custom apps)',
        type: 'secret',
        placeholder: 'shpat_…',
        help: 'Only if you made a custom app in the Shopify admin before 2026. Its “API secret key” goes in Client secret.',
      },
      {
        key: 'orderUpdates',
        label: 'Show new, shipped, cancelled and refunded orders in the conversation',
        type: 'boolean',
        default: false,
      },
    ],
    actions: [
      {
        id: 'draft-order',
        label: 'Create cart',
        description: 'Build a cart and insert its checkout link.',
        placement: 'composer',
        inputs: [
          {
            key: 'item',
            label: 'Product name or SKU',
            type: 'text',
            required: true,
            placeholder: 'Blue mug',
          },
          { key: 'quantity', label: 'Quantity', type: 'number', default: 1 },
          {
            key: 'price',
            label: 'Custom price',
            type: 'text',
            placeholder: 'Blank for the store price',
            help: 'With a price, the item doesn’t have to be in your store.',
          },
        ],
      },
      {
        id: 'discount-code',
        label: 'Create discount code',
        description: 'Create a one-use discount code and insert it.',
        placement: 'composer',
        inputs: [
          { key: 'value', label: 'Discount', type: 'text', required: true, placeholder: '10%' },
          { key: 'days', label: 'Expires after (days)', type: 'number', default: 30 },
        ],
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

  async runAction(ctx, req) {
    if (req.actionId === 'draft-order') {
      return draftOrder(ctx, req);
    }
    if (req.actionId === 'discount-code') return discountCode(ctx, req.input);
    throw new Error('Unknown action.');
  },

  webhooks: {
    enabled: (ctx) => ctx.settings.orderUpdates === true,
    async connect(ctx, { url }) {
      if (!str(ctx.settings.clientSecret)) {
        throw new Error('Order updates need the client secret (“API secret key” on older apps).');
      }
      const have = await hooks(ctx);
      for (const w of have) if (w.uri === url || w.mine) await removeHook(ctx, w.id);
      const ids: string[] = [];
      try {
        for (const topic of HOOK_TOPICS) {
          const r = await gql<{
            webhookSubscriptionCreate: {
              webhookSubscription: { id: string } | null;
              userErrors: UserErrors;
            };
          }>(
            ctx,
            `mutation CommsHook($topic: WebhookSubscriptionTopic!, $input: WebhookSubscriptionInput!) {
              webhookSubscriptionCreate(topic: $topic, webhookSubscription: $input) {
                webhookSubscription { id }
                userErrors { message }
              }
            }`,
            { topic, input: { uri: url, format: 'JSON' } },
          );
          check(r.webhookSubscriptionCreate.userErrors);
          ids.push(r.webhookSubscriptionCreate.webhookSubscription!.id);
        }
      } finally {
        // Even after a failure half way, so the next try can clean up.
        await ctx.storage.set(HOOK, ids);
      }
    },
    async disconnect(ctx) {
      for (const id of (await ctx.storage.get<string[]>(HOOK)) ?? []) await removeHook(ctx, id);
      await ctx.storage.delete(HOOK);
    },
    // Read from the settings, not the stored copy, so a rotated secret counts at once.
    verify: (ctx, req) => {
      const clientSecret = str(ctx.settings.clientSecret);
      return (
        Boolean(clientSecret) &&
        safeEqual(
          req.headers['x-shopify-hmac-sha256'] ?? '',
          hmac(clientSecret, req.body, 'base64'),
        )
      );
    },
    handle: (_ctx, req) => orderUpdates(req.headers['x-shopify-topic'] ?? '', parseBody(req.body)),
  },
});

const HOOK = 'shopify:webhooks';

async function hooks(ctx: PluginContext<Settings>) {
  const mine = new Set((await ctx.storage.get<string[]>(HOOK)) ?? []);
  const r = await gql<{ webhookSubscriptions: { nodes: { id: string; uri: string }[] } }>(
    ctx,
    '{ webhookSubscriptions(first: 100) { nodes { id uri } } }',
    {},
  );
  return r.webhookSubscriptions.nodes.map((n) => ({ ...n, mine: mine.has(n.id) }));
}

async function removeHook(ctx: PluginContext<Settings>, id: string) {
  // A subscription that is already gone comes back as a userError: fine.
  await gql(
    ctx,
    'mutation ($id: ID!) { webhookSubscriptionDelete(id: $id) { userErrors { message } } }',
    { id },
  );
}

interface OrderPayload {
  id: number | string;
  order_id?: number | string;
  name?: string;
  email?: string | null;
  phone?: string | null;
  total_price?: string;
  currency?: string;
  cancel_reason?: string | null;
  note?: string | null;
  customer?: {
    first_name?: string | null;
    last_name?: string | null;
    email?: string | null;
    phone?: string | null;
  } | null;
  shipping_address?: { phone?: string | null } | null;
  billing_address?: { phone?: string | null } | null;
  note_attributes?: { name: string; value: string }[];
  fulfillments?: { tracking_company?: string | null; tracking_url?: string | null }[];
  transactions?: { amount?: string; currency?: string; kind?: string; status?: string }[];
}

export function orderUpdates(topic: string, o: OrderPayload): InboundUpdate[] {
  const refund = topic === 'refunds/create';
  const orderId = refund ? o.order_id : o.id;
  if (!orderId) return [];
  const present = (xs: (string | null | undefined)[]) => [
    ...new Set(xs.map((x) => str(x)).filter(Boolean)),
  ];
  const base = {
    dedupeKey: `${topic}:${o.id}`,
    // A refund names only its order, so it follows that order's conversation.
    key: `order:${orderId}`,
    ref: o.note_attributes?.find((a) => a.name === REF_ATTRIBUTE)?.value ?? null,
    emails: present([o.email, o.customer?.email]).map((e) => e.toLowerCase()),
    phones: present([
      o.phone,
      o.customer?.phone,
      o.shipping_address?.phone,
      o.billing_address?.phone,
    ]),
  };
  const who = present([o.customer?.first_name, o.customer?.last_name]).join(' ') || 'Customer';
  switch (topic) {
    case 'orders/create':
      return [
        {
          ...base,
          text: `${who} placed order ${o.name} for ${money(o.total_price, o.currency)} (Shopify)`,
        },
      ];
    case 'orders/fulfilled': {
      const f = o.fulfillments?.[o.fulfillments.length - 1];
      const via = str(f?.tracking_company);
      const track = str(f?.tracking_url);
      return [
        {
          ...base,
          text: `Order ${o.name} shipped${via ? ` with ${via}` : ''}${track ? `: ${track}` : ''} (Shopify)`,
        },
      ];
    }
    case 'orders/cancelled':
      return [
        {
          ...base,
          text: `Order ${o.name} was cancelled${o.cancel_reason ? ` (${humanize(o.cancel_reason).toLowerCase()})` : ''} (Shopify)`,
        },
      ];
    case 'refunds/create': {
      const paid = (o.transactions ?? []).filter(
        (t) => t.kind === 'refund' && t.status === 'success',
      );
      if (!paid.length) return []; // a restock without money moving
      const total = paid.reduce((n, t) => n + Number(t.amount ?? 0), 0);
      return [{ ...base, text: `${money(total, paid[0]!.currency)} was refunded (Shopify)` }];
    }
    default:
      return [];
  }
}

function amountText(raw: unknown): string | null {
  const text = str(raw)
    .replace(/^[^\d.-]+/, '')
    .replace(/,(?=\d{3}(\D|$))/g, '');
  if (!text) return null;
  if (!/^\d+(\.\d+)?$/.test(text)) throw new ActionInputError('Enter a price, like 49.50.');
  return text;
}

async function draftOrder(ctx: PluginContext<Settings>, req: ActionRequest): Promise<ActionResult> {
  const { input, subject } = req;
  const item = str(input.item);
  if (!item) throw new ActionInputError('Say which product.');
  const quantity = str(input.quantity) ? Number(input.quantity) : 1;
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 999) {
    throw new ActionInputError('Quantity has to be a whole number from 1.');
  }
  const price = amountText(input.price);
  let line: Record<string, unknown>;
  if (price !== null) {
    const { shop } = await gql<{ shop: { currencyCode: string } }>(
      ctx,
      '{ shop { currencyCode } }',
      {},
    );
    line = {
      title: item,
      quantity,
      originalUnitPriceWithCurrency: { amount: price, currencyCode: shop.currencyCode },
    };
  } else {
    line = { variantId: await findVariant(ctx, item), quantity };
  }

  const ref = await threadRef(ctx, req);
  const q = shopifyCustomerQuery(subject);
  const customer = q
    ? (
        await gql<{ customers: { nodes: { id: string }[] } }>(
          ctx,
          'query ($q: String!) { customers(first: 1, query: $q) { nodes { id } } }',
          { q },
        )
      ).customers.nodes[0]
    : null;

  const r = await gql<{
    draftOrderCreate: {
      draftOrder: {
        name: string;
        invoiceUrl: string | null;
        totalPriceSet: { shopMoney: { amount: string; currencyCode: string } };
      } | null;
      userErrors: UserErrors;
    };
  }>(
    ctx,
    `mutation CommsCart($input: DraftOrderInput!) {
      draftOrderCreate(input: $input) {
        draftOrder {
          name
          invoiceUrl
          totalPriceSet { shopMoney { amount currencyCode } }
        }
        userErrors { message }
      }
    }`,
    {
      input: {
        lineItems: [line],
        tags: ['Comms'],
        ...(ref ? { customAttributes: [{ key: REF_ATTRIBUTE, value: ref }] } : {}),
        ...(customer
          ? { purchasingEntity: { customerId: customer.id } }
          : subject.emails[0]
            ? { email: subject.emails[0] }
            : {}),
      },
    },
  );
  check(r.draftOrderCreate.userErrors);
  const d = r.draftOrderCreate.draftOrder;
  if (!d?.invoiceUrl) throw new Error('Shopify made the cart but gave no checkout link.');
  const total = money(d.totalPriceSet.shopMoney.amount, d.totalPriceSet.shopMoney.currencyCode);
  return { insertText: d.invoiceUrl, toast: `Cart ${d.name} for ${total} added to your reply.` };
}

/** One variant by exact SKU or by name. Two that fit is a question, not a guess. */
async function findVariant(ctx: PluginContext<Settings>, item: string): Promise<string> {
  const quoted = `"${item.replace(/["\\]/g, ' ').trim()}"`;
  type Variant = { id: string; displayName: string; sku: string | null };
  const r = await gql<{
    bySku: { nodes: Variant[] };
    byName: { nodes: { variants: { nodes: Variant[] } }[] };
  }>(
    ctx,
    `query CommsVariants($sku: String!, $name: String!) {
      bySku: productVariants(first: 5, query: $sku) { nodes { id displayName sku } }
      byName: products(first: 5, query: $name) {
        nodes { variants(first: 20) { nodes { id displayName sku } } }
      }
    }`,
    { sku: `sku:${quoted}`, name: `title:${quoted}` },
  );
  const found = [
    ...new Map(
      [...r.bySku.nodes, ...r.byName.nodes.flatMap((p) => p.variants.nodes)].map((v) => [v.id, v]),
    ).values(),
  ];
  const wanted = item.toLowerCase();
  // "Blue mug - Default Title" is how Shopify names a product with no options.
  const label = (v: { displayName: string }) => v.displayName.replace(/ - Default Title$/, '');
  const exact = found.filter(
    (v) => v.sku?.toLowerCase() === wanted || label(v).toLowerCase() === wanted,
  );
  const pick = exact.length === 1 ? exact[0] : found.length === 1 ? found[0] : null;
  if (pick) return pick.id;
  if (!found.length) {
    throw new ActionInputError(
      `Nothing in your store matches “${item}”. Add a custom price to sell it anyway.`,
    );
  }
  throw new ActionInputError(
    `Several products match “${item}”: ${found
      .slice(0, 8)
      .map((v) => label(v) + (v.sku ? ` (${v.sku})` : ''))
      .join(', ')}. Use the SKU or the full name.`,
  );
}

/** Letters and digits nobody misreads in a text message. */
function randomCode(): string {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  return Array.from({ length: 8 }, () => chars[randomInt(chars.length)]).join('');
}

async function discountCode(
  ctx: PluginContext<Settings>,
  input: Record<string, unknown>,
): Promise<ActionResult> {
  const raw = str(input.value);
  const percent = /^(\d+(?:\.\d+)?)\s*%$/.exec(raw);
  let value: Record<string, unknown>;
  let label: string;
  if (percent) {
    const n = Number(percent[1]);
    if (n <= 0 || n > 100) throw new ActionInputError('A percentage has to be between 0 and 100.');
    value = { percentage: n / 100 };
    label = `${n}% off`;
  } else {
    let amount: string | null = null;
    try {
      amount = amountText(raw);
    } catch {
      /* same message as an empty one */
    }
    if (!amount || Number(amount) <= 0)
      throw new ActionInputError('Enter a discount, like 10% or 5.00.');
    const { shop } = await gql<{ shop: { currencyCode: string } }>(
      ctx,
      '{ shop { currencyCode } }',
      {},
    );
    value = { discountAmount: { amount, appliesOnEachItem: false } };
    label = `${money(amount, shop.currencyCode)} off`;
  }
  const days = str(input.days) ? Number(input.days) : 30;
  if (!Number.isInteger(days) || days < 1 || days > 3650) {
    throw new ActionInputError('Expiry has to be a whole number of days.');
  }
  const code = randomCode();
  const now = Date.now();
  const r = await gql<{ discountCodeBasicCreate: { userErrors: UserErrors } }>(
    ctx,
    `mutation CommsDiscount($input: DiscountCodeBasicInput!) {
      discountCodeBasicCreate(basicCodeDiscount: $input) { userErrors { message } }
    }`,
    {
      input: {
        title: `Comms: ${label}`,
        code,
        startsAt: new Date(now).toISOString(),
        endsAt: new Date(now + days * 24 * 3600_000).toISOString(),
        context: { all: 'ALL' },
        customerGets: { value, items: { all: true } },
        usageLimit: 1,
        appliesOncePerCustomer: true,
      },
    },
  );
  check(r.discountCodeBasicCreate.userErrors);
  return { insertText: `Here’s a code for ${label}: ${code}`, toast: 'Discount code created.' };
}
