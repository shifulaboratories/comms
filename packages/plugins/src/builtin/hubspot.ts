import {
  definePlugin,
  type Card,
  type CrmContact,
  type PluginContext,
  type Subject,
} from '@comms/plugin-sdk';
import { humanize, money, requestJson, shortDate, splitName, str, transcript } from './http.js';

/**
 * HubSpot: contact + deals in the sidebar, and two-way contact sync.
 *
 *  - Comms → HubSpot: people you talk to are found (or created) as contacts,
 *    and conversations are logged as notes on their timeline.
 *  - HubSpot → Comms: names and companies edited in HubSpot flow back to the
 *    matching Comms contact.
 *
 * Auth is a private-app access token (Settings → Integrations → Private apps)
 * with crm.objects.contacts.read/write and crm.objects.deals.read.
 */
type Settings = {
  accessToken?: string;
  createContacts?: boolean;
  logConversations?: string; // 'on_close' | 'off'
  pullContacts?: boolean;
};

const BASE = 'https://api.hubapi.com';
const PROPS = [
  'firstname',
  'lastname',
  'email',
  'phone',
  'mobilephone',
  'company',
  'lifecyclestage',
  'hs_lead_status',
  'jobtitle',
  'lastmodifieddate',
  'hs_additional_emails',
];

function call<T>(ctx: PluginContext<Settings>, path: string, init: RequestInit = {}) {
  const token = str(ctx.settings.accessToken);
  if (!token) throw new Error('Add a HubSpot private app access token.');
  return requestJson<T>(ctx.fetch, `${BASE}${path}`, {
    vendor: 'HubSpot',
    ...init,
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      ...(init.headers ?? {}),
    },
  });
}

async function portalId(ctx: PluginContext<Settings>): Promise<string | null> {
  const cached = await ctx.storage.get<string>('portalId');
  if (cached) return cached;
  try {
    const info = await call<{ portalId: number }>(ctx, '/account-info/v3/details');
    const id = String(info.portalId);
    await ctx.storage.set('portalId', id, 7 * 24 * 3600);
    return id;
  } catch {
    return null;
  }
}

function recordUrl(portal: string | null, objectType: string, id: string) {
  return portal
    ? `https://app.hubspot.com/contacts/${portal}/record/${objectType}/${id}`
    : undefined;
}

interface HsObject {
  id: string;
  properties: Record<string, string | null>;
  updatedAt?: string;
}

/** OR across email and both phone properties — each filter group is one alternative. */
export function hubspotFilterGroups(subject: Subject) {
  const groups: { filters: { propertyName: string; operator: string; value: string }[] }[] = [];
  for (const e of subject.emails.slice(0, 2))
    groups.push({ filters: [{ propertyName: 'email', operator: 'EQ', value: e }] });
  for (const p of subject.phones.slice(0, 1)) {
    groups.push({ filters: [{ propertyName: 'phone', operator: 'EQ', value: p }] });
    groups.push({ filters: [{ propertyName: 'mobilephone', operator: 'EQ', value: p }] });
  }
  return groups.slice(0, 5); // HubSpot allows at most 5 groups
}

async function findContact(
  ctx: PluginContext<Settings>,
  subject: Subject,
): Promise<HsObject | null> {
  const filterGroups = hubspotFilterGroups(subject);
  if (!filterGroups.length) return null;
  const res = await call<{ results: HsObject[] }>(ctx, '/crm/v3/objects/contacts/search', {
    method: 'POST',
    body: JSON.stringify({ filterGroups, properties: PROPS, limit: 1 }),
  });
  return res.results[0] ?? null;
}

function contactName(p: Record<string, string | null>) {
  return [p.firstname, p.lastname].filter(Boolean).join(' ').trim() || null;
}

export function toCrmContact(o: HsObject, portal: string | null): CrmContact {
  const p = o.properties;
  const emails = [p.email, ...(p.hs_additional_emails ?? '').split(';')]
    .map((e) => str(e).toLowerCase())
    .filter(Boolean);
  return {
    externalId: o.id,
    url: recordUrl(portal, '0-1', o.id),
    name: contactName(p),
    company: p.company || null,
    emails,
    phones: [p.phone, p.mobilephone].map(str).filter(Boolean),
    updatedAt: p.lastmodifieddate ?? o.updatedAt,
  };
}

export default definePlugin<Settings>({
  manifest: {
    id: 'hubspot',
    name: 'HubSpot',
    version: '1.0.0',
    description:
      'Contact and deals in the sidebar; two-way contact sync and conversations logged to the timeline.',
    author: 'Comms',
    homepage: 'https://developers.hubspot.com/docs/api/crm/contacts',
    domain: 'hubspot.com',
    category: 'crm',
    capabilities: ['lookup', 'crm'],
    settings: [
      {
        key: 'accessToken',
        label: 'Private app access token',
        type: 'secret',
        required: true,
        placeholder: 'pat-na1-…',
        help: 'HubSpot → Settings → Integrations → Private apps. Scopes: crm.objects.contacts.read, crm.objects.contacts.write, crm.objects.deals.read.',
      },
      {
        key: 'createContacts',
        label: 'Create HubSpot contacts for new people',
        type: 'boolean',
        default: true,
      },
      {
        key: 'logConversations',
        label: 'Log conversations to the contact timeline',
        type: 'select',
        default: 'on_close',
        options: [
          { value: 'on_close', label: 'When a conversation is closed' },
          { value: 'off', label: 'Don’t log' },
        ],
      },
      {
        key: 'pullContacts',
        label: 'Update Comms names and companies from HubSpot',
        type: 'boolean',
        default: true,
      },
    ],
  },

  async test(ctx) {
    await call(ctx, '/crm/v3/objects/contacts?limit=1');
    const portal = await portalId(ctx);
    return { ok: true, message: portal ? `Connected to portal ${portal}.` : 'Connected.' };
  },

  async lookup(ctx, subject) {
    const contact = await findContact(ctx, subject);
    if (!contact) return { cards: [] };
    const portal = await portalId(ctx);
    const p = contact.properties;

    const deals = await call<{ results: HsObject[] }>(ctx, '/crm/v3/objects/deals/search', {
      method: 'POST',
      body: JSON.stringify({
        filterGroups: [
          {
            filters: [{ propertyName: 'associations.contact', operator: 'EQ', value: contact.id }],
          },
        ],
        properties: [
          'dealname',
          'amount',
          'dealstage',
          'closedate',
          'pipeline',
          'hs_is_closed_won',
          'hs_is_closed',
        ],
        sorts: [{ propertyName: 'createdate', direction: 'DESCENDING' }],
        limit: 5,
      }),
    }).catch(() => ({ results: [] as HsObject[] }));

    const card: Card = {
      title: contactName(p) || p.email || 'HubSpot contact',
      subtitle: [p.jobtitle, p.company].filter(Boolean).join(' at ') || undefined,
      url: recordUrl(portal, '0-1', contact.id),
      badge: p.lifecyclestage ? { label: humanize(p.lifecyclestage), tone: 'info' } : undefined,
      fields: [
        ...(p.email ? [{ label: 'Email', value: p.email }] : []),
        ...(p.hs_lead_status ? [{ label: 'Lead status', value: humanize(p.hs_lead_status) }] : []),
      ],
      itemsTitle: deals.results.length ? 'Deals' : undefined,
      items: deals.results.map((d) => ({
        title: d.properties.dealname || 'Deal',
        subtitle: [
          humanize(d.properties.dealstage),
          d.properties.closedate ? `closes ${shortDate(d.properties.closedate)}` : '',
        ]
          .filter(Boolean)
          .join(' · '),
        meta: d.properties.amount ? money(d.properties.amount, 'USD') : undefined,
        href: recordUrl(portal, '0-3', d.id),
        badge:
          d.properties.hs_is_closed_won === 'true'
            ? { label: 'Won', tone: 'success' }
            : d.properties.hs_is_closed === 'true'
              ? { label: 'Lost', tone: 'neutral' }
              : undefined,
      })),
    };
    const summary =
      `HubSpot contact${p.lifecyclestage ? ` (${humanize(p.lifecyclestage)})` : ''}${p.company ? ` at ${p.company}` : ''}.` +
      (deals.results.length
        ? ` Deals: ${deals.results.map((d) => `${d.properties.dealname} – ${humanize(d.properties.dealstage)}`).join('; ')}.`
        : '');
    return { cards: [card], summary };
  },

  crm: {
    async upsertContact(ctx, subject) {
      const existing = await findContact(ctx, subject);
      const portal = await portalId(ctx);
      if (existing)
        return {
          externalId: existing.id,
          url: recordUrl(portal, '0-1', existing.id),
          created: false,
        };
      if (ctx.settings.createContacts === false)
        throw new Error('Not in HubSpot and contact creation is off.');
      if (!subject.emails.length && !subject.phones.length)
        throw new Error('No email or phone to create a contact with.');
      const { first, last } = splitName(subject.name);
      const properties: Record<string, string> = {};
      if (first) properties.firstname = first;
      if (last) properties.lastname = last;
      if (subject.emails[0]) properties.email = subject.emails[0];
      if (subject.phones[0]) properties.phone = subject.phones[0];
      if (subject.company) properties.company = subject.company;
      const created = await call<HsObject>(ctx, '/crm/v3/objects/contacts', {
        method: 'POST',
        body: JSON.stringify({ properties }),
      });
      return { externalId: created.id, url: recordUrl(portal, '0-1', created.id), created: true };
    },

    async logConversation(ctx, externalId, log) {
      if (ctx.settings.logConversations === 'off') return;
      await call(ctx, '/crm/v3/objects/notes', {
        method: 'POST',
        body: JSON.stringify({
          properties: {
            hs_timestamp: log.endedAt,
            hs_note_body: transcript(log).replace(/\n/g, '<br>'),
          },
          // 202 = note → contact (HUBSPOT_DEFINED)
          associations: [
            {
              to: { id: externalId },
              types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 202 }],
            },
          ],
        }),
      });
    },

    async pullContacts(ctx, cursor) {
      if (ctx.settings.pullContacts === false) return { contacts: [], cursor };
      // First run: only look back a day — this is for edits, not an import.
      const since = cursor ?? new Date(Date.now() - 24 * 3600 * 1000).toISOString();
      const res = await call<{ results: HsObject[]; paging?: unknown }>(
        ctx,
        '/crm/v3/objects/contacts/search',
        {
          method: 'POST',
          body: JSON.stringify({
            filterGroups: [
              {
                filters: [
                  {
                    propertyName: 'lastmodifieddate',
                    operator: 'GT',
                    value: String(Date.parse(since)),
                  },
                ],
              },
            ],
            sorts: [{ propertyName: 'lastmodifieddate', direction: 'ASCENDING' }],
            properties: PROPS,
            limit: 100,
          }),
        },
      );
      const portal = await portalId(ctx);
      const contacts = res.results.map((o) => toCrmContact(o, portal));
      const last = contacts[contacts.length - 1]?.updatedAt;
      return { contacts, cursor: last ?? since, hasMore: res.results.length === 100 };
    },
  },
});
