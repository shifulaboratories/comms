import {
  definePlugin,
  type Card,
  type CommsEvent,
  type ConversationLog,
  type CrmContact,
  type PluginContext,
  type Subject,
} from '@comms/plugin-sdk';
import {
  ApiError,
  humanize,
  money,
  requestJson,
  shortDate,
  splitName,
  str,
  textToHtml,
  transcript,
} from './http.js';

/**
 * HubSpot: contact + deals in the sidebar, and two-way contact sync.
 *
 *  - Comms → HubSpot: people you talk to are found (or created) as contacts,
 *    and conversations are logged on their timeline as text messages.
 *    Optionally, "last texted" style properties are kept on the contact.
 *  - HubSpot → Comms: names and companies edited in HubSpot flow back to the
 *    matching Comms contact.
 *
 * Auth is a Service Key (Development → Keys → Service keys). HubSpot stopped
 * new private apps in October 2026; tokens from existing ones are sent the same
 * way and keep working, which is why the setting is still called accessToken.
 */
type Settings = {
  accessToken?: string;
  createContacts?: boolean;
  logConversations?: string; // 'on_close' | 'off'
  logAs?: string; // 'message' | 'note'
  textingProperties?: boolean;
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
  if (!token) throw new Error('Add a HubSpot service key.');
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

// ---- Timeline -------------------------------------------------------------------

/** The channels HubSpot has a message type for. Anything else is logged as a note. */
const MESSAGE_CHANNELS: Record<string, string> = {
  imessage: 'SMS',
  sms: 'SMS',
  whatsapp: 'WHATS_APP',
  linkedin: 'LINKEDIN_MESSAGE',
};

/** The timeline record for a conversation: a Communication (message) or a note. */
export function timelineRecord(log: ConversationLog, logAs: string) {
  const channel = MESSAGE_CHANNELS[log.channel ?? 'imessage'];
  const body = textToHtml(transcript(log));
  // A stretch of only internal notes never reached the customer, so it isn't a message.
  const texted = log.messages.some((m) => m.direction !== 'note');
  if (logAs !== 'note' && channel && texted)
    return {
      objectType: 'communications',
      associationTypeId: 81, // communication → contact
      properties: {
        hs_communication_channel_type: channel,
        hs_communication_logged_from: 'CRM',
        hs_communication_body: body,
        hs_timestamp: log.endedAt,
      },
    };
  return {
    objectType: 'notes',
    associationTypeId: 202, // note → contact
    properties: { hs_timestamp: log.endedAt, hs_note_body: body },
  };
}

// ---- Texting properties ------------------------------------------------------------

const PROPERTY_GROUP = 'comms_texting';
const TEXTING_PROPERTIES = [
  {
    name: 'comms_last_text_received',
    label: 'Last text received',
    type: 'datetime',
    fieldType: 'date',
    description: 'When this person last texted you, from Comms.',
  },
  {
    name: 'comms_last_text_sent',
    label: 'Last text sent',
    type: 'datetime',
    fieldType: 'date',
    description: 'When your team last texted this person, from Comms.',
  },
  {
    name: 'comms_conversation_status',
    label: 'Text conversation status',
    type: 'string',
    fieldType: 'text',
    description: 'open, pending, snoozed or closed, from Comms.',
  },
  {
    name: 'comms_conversation_url',
    label: 'Text conversation link',
    type: 'string',
    fieldType: 'text',
    description: 'Opens the conversation in Comms.',
  },
];

/** Create the property group and properties once; "already exists" (409) is fine. */
async function ensureProperties(ctx: PluginContext<Settings>): Promise<void> {
  if (await ctx.storage.get<boolean>('propertiesReady')) return;
  const create = async (path: string, body: unknown) => {
    try {
      await call(ctx, path, { method: 'POST', body: JSON.stringify(body) });
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) return;
      if (err instanceof ApiError && err.status === 403)
        throw new Error(
          'HubSpot refused to create the texting properties. Add the crm.schemas.contacts.write scope to your service key.',
        );
      throw err;
    }
  };
  await create('/crm/v3/properties/contacts/groups', {
    name: PROPERTY_GROUP,
    label: 'Texting (Comms)',
  });
  for (const p of TEXTING_PROPERTIES)
    await create('/crm/v3/properties/contacts', { ...p, groupName: PROPERTY_GROUP });
  await ctx.storage.set('propertiesReady', true);
}

interface TextingState {
  received?: string;
  sent?: string;
  status?: string;
  url?: string | null;
}

/** Update the properties, never moving a "last text" date backwards (events can arrive late). */
async function writeTexting(
  ctx: PluginContext<Settings>,
  externalId: string,
  next: TextingState,
): Promise<void> {
  await ensureProperties(ctx);
  const key = `texting:${externalId}`;
  const prev = (await ctx.storage.get<TextingState>(key)) ?? {};
  const properties: Record<string, string> = {};
  const state = { ...prev };
  for (const k of ['received', 'sent'] as const) {
    const at = next[k];
    if (at && (!prev[k] || at > prev[k]!)) {
      state[k] = at;
      properties[`comms_last_text_${k}`] = at;
    }
  }
  if (next.status && next.status !== prev.status) {
    state.status = next.status;
    properties.comms_conversation_status = next.status;
  }
  if (next.url && next.url !== prev.url) {
    state.url = next.url;
    properties.comms_conversation_url = next.url;
  }
  if (!Object.keys(properties).length) return;
  try {
    await call(ctx, `/crm/v3/objects/contacts/${encodeURIComponent(externalId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ properties }),
    });
  } catch (err) {
    // Someone may have deleted a property in HubSpot: re-create them on the retry.
    if (err instanceof ApiError && err.status === 400) await ctx.storage.delete('propertiesReady');
    throw err;
  }
  await ctx.storage.set(key, state);
}

const contactKey = (commsContactId: string) => `contact:${commsContactId}`;

/** Remember who is who, so a busy thread doesn't search HubSpot on every text. */
async function rememberContact(
  ctx: PluginContext<Settings>,
  commsContactId: string | null,
  externalId: string,
) {
  // '' = not in HubSpot; looked up again after ten minutes.
  if (commsContactId)
    await ctx.storage.set(
      contactKey(commsContactId),
      externalId,
      externalId ? 7 * 24 * 3600 : 10 * 60,
    );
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
    version: '1.1.0',
    description:
      'Contact and deals in the sidebar; two-way contact sync, texts logged to the timeline and texting properties on contacts.',
    author: 'Comms',
    homepage:
      'https://developers.hubspot.com/docs/apps/developer-platform/build-apps/authentication/account-service-keys',
    domain: 'hubspot.com',
    category: 'crm',
    capabilities: ['lookup', 'crm', 'events'],
    events: ['message.received', 'message.sent', 'conversation.updated'],
    settings: [
      {
        key: 'accessToken',
        label: 'Service key',
        type: 'secret',
        required: true,
        placeholder: 'pat-na1-…',
        help: 'HubSpot → Development → Keys → Service keys → Create service key. Scopes: crm.objects.contacts.read, crm.objects.contacts.write, crm.objects.deals.read. A token from an existing private app also works.',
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
        key: 'logAs',
        label: 'Log them as',
        type: 'select',
        default: 'message',
        options: [
          { value: 'message', label: 'Text messages (SMS)' },
          { value: 'note', label: 'Notes' },
        ],
      },
      {
        key: 'textingProperties',
        label: 'Keep texting properties on HubSpot contacts',
        type: 'boolean',
        help: 'Last text received, last text sent, status and a link, for lists and workflows. The key also needs the crm.schemas.contacts.write scope.',
        default: false,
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
    if (ctx.settings.textingProperties === true) {
      await ctx.storage.delete('propertiesReady'); // check for real, not from memory
      await ensureProperties(ctx);
    }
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
      if (existing) {
        await rememberContact(ctx, subject.contactId, existing.id);
        return {
          externalId: existing.id,
          url: recordUrl(portal, '0-1', existing.id),
          created: false,
        };
      }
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
      await rememberContact(ctx, subject.contactId, created.id);
      return { externalId: created.id, url: recordUrl(portal, '0-1', created.id), created: true };
    },

    async logConversation(ctx, externalId, log) {
      if (ctx.settings.textingProperties === true) {
        const last = (d: string) => log.messages.filter((m) => m.direction === d).at(-1)?.at;
        // Best effort here: failing would retry the job and log the thread twice.
        await writeTexting(ctx, externalId, {
          received: last('inbound'),
          sent: last('outbound'),
          status: log.status,
          url: log.url,
        }).catch((err: Error) =>
          ctx.log.warn('could not update texting properties', { err: err.message }),
        );
      }
      if (ctx.settings.logConversations === 'off') return;
      const record = timelineRecord(log, str(ctx.settings.logAs));
      await call(ctx, `/crm/v3/objects/${record.objectType}`, {
        method: 'POST',
        body: JSON.stringify({
          properties: record.properties,
          associations: [
            {
              to: { id: externalId },
              types: [
                {
                  associationCategory: 'HUBSPOT_DEFINED',
                  associationTypeId: record.associationTypeId,
                },
              ],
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

  /** Keep the texting properties current. Does nothing unless the admin turned them on. */
  async onEvent(ctx, event: CommsEvent) {
    if (ctx.settings.textingProperties !== true) return;
    const { conversation, message, changes } = event.data;
    const contact = conversation?.contact;
    if (!conversation || !contact || conversation.isGroup) return;
    if (event.type === 'conversation.updated' && !changes?.status) return;

    const find = async () => {
      const found = await findContact(ctx, { ...contact, contactId: contact.id });
      await rememberContact(ctx, contact.id, found?.id ?? '');
      return found?.id ?? '';
    };
    const known = await ctx.storage.get<string>(contactKey(contact.id));
    const externalId = known ?? (await find());
    if (!externalId) return; // not in HubSpot (yet): set when the conversation is logged
    const next: TextingState = {
      received: event.type === 'message.received' ? message?.createdAt : undefined,
      sent: event.type === 'message.sent' ? message?.createdAt : undefined,
      status: conversation.status,
      url: conversation.url,
    };
    try {
      await writeTexting(ctx, externalId, next);
    } catch (err) {
      // Deleted or merged in HubSpot since we last looked: find them again, once.
      if (!known || !(err instanceof ApiError) || err.status !== 404) throw err;
      const again = await find();
      if (again) await writeTexting(ctx, again, next);
    }
  },
});
