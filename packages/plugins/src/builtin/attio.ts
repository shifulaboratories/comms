import {
  definePlugin,
  type Card,
  type CrmContact,
  type PluginContext,
  type Subject,
} from '@comms/plugin-sdk';
import { ApiError, money, requestJson, shortDate, splitName, str, transcript } from './http.js';

/**
 * Attio: person + deals in the sidebar, people found or created, and
 * conversations logged as notes.
 *
 * Attio's API has no "changed since" filter, so instead of `pullContacts` this
 * app implements `getContacts`: Comms re-reads the people it has linked and
 * works out what changed.
 *
 * Auth is a workspace access token (Workspace settings → Developers).
 */
type Settings = {
  accessToken?: string;
  createContacts?: boolean;
  logConversations?: string; // 'on_close' | 'off'
  pullContacts?: boolean;
};

const BASE = 'https://api.attio.com/v2';

function call<T>(ctx: PluginContext<Settings>, path: string, init: RequestInit = {}) {
  const token = str(ctx.settings.accessToken);
  if (!token) throw new Error('Add an Attio access token.');
  return requestJson<T>(ctx.fetch, `${BASE}${path}`, {
    vendor: 'Attio',
    ...init,
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      ...(init.headers ?? {}),
    },
  });
}

/** Every attribute is a list of values; single-value attributes have at most one. */
type Value = { active_from?: string } & Record<string, unknown>;
interface AttioRecord {
  id: { record_id: string };
  created_at?: string;
  web_url?: string;
  values: Record<string, Value[] | undefined>;
}

async function query(
  ctx: PluginContext<Settings>,
  object: string,
  filter: unknown,
  limit: number,
): Promise<AttioRecord[]> {
  const res = await call<{ data: AttioRecord[] }>(ctx, `/objects/${object}/records/query`, {
    method: 'POST',
    body: JSON.stringify({ filter, limit }),
  });
  return res.data;
}

function first(r: AttioRecord, attribute: string): Value | undefined {
  return r.values[attribute]?.[0];
}

function all(r: AttioRecord, attribute: string, field: string): string[] {
  return (r.values[attribute] ?? []).map((v) => str(v[field])).filter(Boolean);
}

function personName(r: AttioRecord): string | null {
  const n = first(r, 'name');
  if (!n) return null;
  return str(n.full_name) || [n.first_name, n.last_name].map(str).filter(Boolean).join(' ') || null;
}

/** Attio rejects numbers that aren't full E.164, such as short codes. */
function validPhones(subject: Subject): string[] {
  return subject.phones.filter((p) => /^\+[1-9]\d{6,14}$/.test(p));
}

export function attioPersonFilter(subject: Subject) {
  const any = [
    ...subject.emails.slice(0, 3).map((e) => ({ email_addresses: e })),
    ...validPhones(subject)
      .slice(0, 3)
      .map((p) => ({ phone_numbers: p })),
  ];
  return any.length ? { $or: any } : null;
}

async function findPerson(
  ctx: PluginContext<Settings>,
  subject: Subject,
): Promise<AttioRecord | null> {
  const filter = attioPersonFilter(subject);
  if (!filter) return null;
  const people = await query(ctx, 'people', filter, 10);
  // Emails are unique in Attio and phone numbers aren't, so an email match wins.
  const byEmail = people.find((p) =>
    all(p, 'email_addresses', 'email_address').some((e) =>
      subject.emails.includes(e.toLowerCase()),
    ),
  );
  return byEmail ?? people[0] ?? null;
}

/** Names of the companies these people point at, by record id. */
async function companyNames(
  ctx: PluginContext<Settings>,
  people: AttioRecord[],
): Promise<Map<string, string>> {
  const ids = [...new Set(people.map((p) => str(first(p, 'company')?.target_record_id)))].filter(
    Boolean,
  );
  if (!ids.length) return new Map();
  const companies = await query(ctx, 'companies', { record_id: { $in: ids } }, ids.length);
  return new Map(companies.map((c) => [c.id.record_id, str(first(c, 'name')?.value)]));
}

export function toCrmContact(r: AttioRecord, companies: Map<string, string>): CrmContact {
  const company = first(r, 'company');
  // When the current name or company was set: the only edits Comms cares about.
  const changed = [first(r, 'name')?.active_from, company?.active_from]
    .filter((d): d is string => Boolean(d))
    .sort((a, b) => Date.parse(a) - Date.parse(b));
  return {
    externalId: r.id.record_id,
    url: r.web_url,
    name: personName(r),
    company: companies.get(str(company?.target_record_id)) || null,
    emails: all(r, 'email_addresses', 'email_address').map((e) => e.toLowerCase()),
    phones: all(r, 'phone_numbers', 'phone_number'),
    updatedAt: changed.at(-1),
  };
}

const REQUIRED_SCOPES: { label: string; accepts: string[] }[] = [
  { label: 'Records (read-write)', accepts: ['record_permission:read-write'] },
  {
    label: 'Object configuration (read)',
    accepts: ['object_configuration:read', 'object_configuration:read-write'],
  },
  { label: 'Notes (read-write)', accepts: ['note:read-write'] },
];

export default definePlugin<Settings>({
  manifest: {
    id: 'attio',
    name: 'Attio',
    version: '1.0.0',
    description: 'Person and deals in the sidebar; two-way sync and conversations logged as notes.',
    author: 'Comms',
    homepage: 'https://docs.attio.com',
    domain: 'attio.com',
    category: 'crm',
    capabilities: ['lookup', 'crm'],
    settings: [
      {
        key: 'accessToken',
        label: 'Access token',
        type: 'secret',
        required: true,
        help: 'Attio → Workspace settings → Developers → New access token (admins only). Scopes: Records read-write, Object configuration read, Notes read-write.',
      },
      {
        key: 'createContacts',
        label: 'Create Attio people for new contacts',
        type: 'boolean',
        default: true,
      },
      {
        key: 'logConversations',
        label: 'Log conversations as notes',
        type: 'select',
        default: 'on_close',
        options: [
          { value: 'on_close', label: 'When a conversation is closed' },
          { value: 'off', label: 'Don’t log' },
        ],
      },
      {
        key: 'pullContacts',
        label: 'Update Comms names and companies from Attio',
        type: 'boolean',
        default: true,
      },
    ],
  },

  async test(ctx) {
    // Attio answers 200 with active:false for a bad token.
    const me = await call<{ active: boolean; scope?: string; workspace_name?: string }>(
      ctx,
      '/self',
    );
    if (!me.active)
      return { ok: false, message: 'Attio doesn’t recognise this token. Was it deleted?' };
    const scopes = str(me.scope).split(/\s+/);
    const missing = REQUIRED_SCOPES.filter((s) => !s.accepts.some((a) => scopes.includes(a)));
    if (missing.length)
      return {
        ok: false,
        message: `The token is missing scopes: ${missing.map((m) => m.label).join(', ')}.`,
      };
    return { ok: true, message: `Connected to ${me.workspace_name ?? 'Attio'}.` };
  },

  async lookup(ctx, subject) {
    const person = await findPerson(ctx, subject);
    if (!person) return { cards: [] };
    const id = person.id.record_id;
    // Deals are optional in an Attio workspace; without them the person still shows.
    const [companies, deals] = await Promise.all([
      companyNames(ctx, [person]).catch(() => new Map<string, string>()),
      query(
        ctx,
        'deals',
        { associated_people: { target_object: 'people', target_record_id: id } },
        50,
      ).catch((err: Error) => {
        ctx.log.warn('could not load Attio deals', { err: err.message });
        return [] as AttioRecord[];
      }),
    ]);
    const c = toCrmContact(person, companies);
    const list = deals
      .sort((a, b) => str(b.created_at).localeCompare(str(a.created_at)))
      .slice(0, 5)
      .map((d) => {
        const value = first(d, 'value');
        return {
          name: str(first(d, 'name')?.value) || 'Deal',
          stage: str((first(d, 'stage')?.status as { title?: string } | undefined)?.title),
          amount: value
            ? money(value.currency_value as number | string, str(value.currency_code) || 'USD')
            : undefined,
          created: shortDate(d.created_at),
          url: d.web_url,
        };
      });
    const card: Card = {
      title: c.name || c.emails[0] || c.phones[0] || 'Attio person',
      subtitle:
        [str(first(person, 'job_title')?.value), c.company].filter(Boolean).join(' at ') ||
        undefined,
      url: c.url,
      fields: [
        ...c.emails.slice(0, 1).map((v) => ({ label: 'Email', value: v })),
        ...c.phones.slice(0, 1).map((v) => ({ label: 'Phone', value: v })),
      ],
      itemsTitle: list.length ? 'Deals' : undefined,
      items: list.map((d) => ({
        title: d.name,
        subtitle: d.created ? `created ${d.created}` : undefined,
        meta: d.amount,
        href: d.url,
        badge: d.stage ? { label: d.stage, tone: 'info' } : undefined,
      })),
    };
    const summary =
      `Attio person${c.company ? ` at ${c.company}` : ''}.` +
      (list.length
        ? ` Deals: ${list.map((d) => `${d.name} (${[d.stage, d.amount].filter(Boolean).join(', ')})`).join('; ')}.`
        : '');
    return { cards: [card], summary };
  },

  crm: {
    async upsertContact(ctx, subject) {
      const found = await findPerson(ctx, subject);
      if (found) return { externalId: found.id.record_id, url: found.web_url, created: false };
      if (ctx.settings.createContacts === false)
        throw new Error('Not in Attio and contact creation is off.');
      const phones = validPhones(subject);
      if (!subject.emails.length && !phones.length)
        throw new Error('No email or full phone number to create a person with.');
      const { first: first_name, last: last_name } = splitName(subject.name);
      const values: Record<string, unknown> = {};
      if (first_name)
        values.name = [
          { first_name, last_name, full_name: [first_name, last_name].filter(Boolean).join(' ') },
        ];
      if (subject.emails.length)
        values.email_addresses = subject.emails.map((email_address) => ({ email_address }));
      if (phones.length) values.phone_numbers = phones.map((p) => ({ original_phone_number: p }));
      try {
        const { data } = await call<{ data: AttioRecord }>(ctx, '/objects/people/records', {
          method: 'POST',
          body: JSON.stringify({ data: { values } }),
        });
        return { externalId: data.id.record_id, url: data.web_url, created: true };
      } catch (err) {
        // Emails are unique: someone may have added this person a moment ago.
        if (!(err instanceof ApiError) || ![400, 409].includes(err.status)) throw err;
        const now = await findPerson(ctx, subject);
        if (!now) throw err;
        return { externalId: now.id.record_id, url: now.web_url, created: false };
      }
    },

    async logConversation(ctx, externalId, log) {
      if (ctx.settings.logConversations === 'off') return;
      const [title, ...rest] = transcript(log).split('\n');
      await call(ctx, '/notes', {
        method: 'POST',
        body: JSON.stringify({
          data: {
            parent_object: 'people',
            parent_record_id: externalId,
            title,
            format: 'plaintext',
            content: rest.join('\n').trim(),
          },
        }),
      });
    },

    async getContacts(ctx, externalIds) {
      if (ctx.settings.pullContacts === false || !externalIds.length) return [];
      const people = await query(
        ctx,
        'people',
        { record_id: { $in: externalIds } },
        externalIds.length,
      );
      const companies = await companyNames(ctx, people);
      return people.map((p) => toCrmContact(p, companies));
    },
  },
});
