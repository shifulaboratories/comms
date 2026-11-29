import {
  definePlugin,
  type Card,
  type CrmContact,
  type PluginContext,
  type Subject,
} from '@comms/plugin-sdk';
import { money, requestJson, shortDate, str, transcript, humanize } from './http.js';

/**
 * Pipedrive: person + deals in the sidebar, two-way person sync, and
 * conversations logged as notes. Auth is a personal API token.
 */
type Settings = {
  companyDomain?: string;
  apiToken?: string;
  createContacts?: boolean;
  logConversations?: string;
  pullContacts?: boolean;
};

function base(ctx: PluginContext<Settings>) {
  const d = str(ctx.settings.companyDomain)
    .replace(/^https?:\/\//, '')
    .replace(/\.pipedrive\.com.*$/, '');
  if (!d) throw new Error('Add your Pipedrive company domain (the "acme" in acme.pipedrive.com).');
  return `https://${d}.pipedrive.com`;
}

function call<T>(ctx: PluginContext<Settings>, path: string, init: RequestInit = {}) {
  const t = str(ctx.settings.apiToken);
  if (!t) throw new Error('Add a Pipedrive API token.');
  return requestJson<{ success: boolean; data: T; additional_data?: Record<string, unknown> }>(
    ctx.fetch,
    `${base(ctx)}/api/v1${path}`,
    {
      vendor: 'Pipedrive',
      ...init,
      headers: { 'x-api-token': t, 'content-type': 'application/json', ...(init.headers ?? {}) },
    },
  );
}

interface PdField {
  value: string;
  primary?: boolean;
}
interface PdPerson {
  id: number;
  name: string;
  email?: PdField[] | string[];
  phone?: PdField[] | string[];
  org_id?: { name?: string } | number | null;
  org_name?: string | null;
  organization?: { name?: string } | null;
  update_time?: string;
  open_deals_count?: number;
}

function values(list: PdField[] | string[] | undefined): string[] {
  return (list ?? [])
    .map((v) => (typeof v === 'string' ? v : v.value))
    .map(str)
    .filter(Boolean);
}

function orgName(p: PdPerson): string | null {
  if (p.org_name) return p.org_name;
  if (p.organization?.name) return p.organization.name;
  if (p.org_id && typeof p.org_id === 'object') return p.org_id.name ?? null;
  return null;
}

async function find(ctx: PluginContext<Settings>, subject: Subject): Promise<PdPerson | null> {
  const terms: [string, string][] = [
    ...subject.emails.slice(0, 2).map((e) => ['email', e] as [string, string]),
    ...subject.phones.slice(0, 1).map((p) => ['phone', p] as [string, string]),
  ];
  for (const [field, term] of terms) {
    const r = await call<{ items: { item: PdPerson }[] }>(
      ctx,
      `/persons/search?term=${encodeURIComponent(term)}&fields=${field}&exact_match=true&limit=1`,
    );
    const hit = r.data?.items?.[0]?.item;
    if (hit) return hit;
  }
  return null;
}

export default definePlugin<Settings>({
  manifest: {
    id: 'pipedrive',
    name: 'Pipedrive',
    version: '1.0.0',
    description: 'Person and deals in the sidebar; two-way sync and conversations logged as notes.',
    author: 'Comms',
    homepage: 'https://developers.pipedrive.com/docs/api/v1',
    domain: 'pipedrive.com',
    category: 'crm',
    capabilities: ['lookup', 'crm'],
    settings: [
      {
        key: 'companyDomain',
        label: 'Company domain',
        type: 'text',
        required: true,
        placeholder: 'acme',
        help: 'The "acme" in acme.pipedrive.com.',
      },
      {
        key: 'apiToken',
        label: 'API token',
        type: 'secret',
        required: true,
        help: 'Pipedrive → Personal preferences → API.',
      },
      {
        key: 'createContacts',
        label: 'Create Pipedrive people for new contacts',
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
        label: 'Update Comms names and companies from Pipedrive',
        type: 'boolean',
        default: true,
      },
    ],
  },

  async test(ctx) {
    const me = await call<{ name: string; company_name: string }>(ctx, '/users/me');
    return { ok: true, message: `Connected to ${me.data.company_name} as ${me.data.name}.` };
  },

  async lookup(ctx, subject) {
    const person = await find(ctx, subject);
    if (!person) return { cards: [] };
    const deals = await call<
      | {
          id: number;
          title: string;
          value: number;
          currency: string;
          status: string;
          stage_id: number;
          expected_close_date: string | null;
        }[]
      | null
    >(
      ctx,
      `/persons/${person.id}/deals?status=all_not_deleted&limit=5&sort=update_time%20DESC`,
    ).catch(() => ({ data: null }));
    const list = deals.data ?? [];
    const card: Card = {
      title: person.name,
      subtitle: orgName(person) ?? undefined,
      url: `${base(ctx)}/person/${person.id}`,
      fields: [
        ...values(person.email)
          .slice(0, 1)
          .map((v) => ({ label: 'Email', value: v })),
        ...values(person.phone)
          .slice(0, 1)
          .map((v) => ({ label: 'Phone', value: v })),
      ],
      itemsTitle: list.length ? 'Deals' : undefined,
      items: list.map((d) => ({
        title: d.title,
        subtitle: d.expected_close_date ? `close ${shortDate(d.expected_close_date)}` : undefined,
        meta: money(d.value, d.currency),
        href: `${base(ctx)}/deal/${d.id}`,
        badge: {
          label: humanize(d.status),
          tone: d.status === 'won' ? 'success' : d.status === 'lost' ? 'neutral' : 'info',
        },
      })),
    };
    const summary =
      `Pipedrive person${orgName(person) ? ` at ${orgName(person)}` : ''}.` +
      (list.length
        ? ` Deals: ${list.map((d) => `${d.title} (${d.status}, ${money(d.value, d.currency)})`).join('; ')}.`
        : '');
    return { cards: [card], summary };
  },

  crm: {
    async upsertContact(ctx, subject) {
      const found = await find(ctx, subject);
      if (found)
        return {
          externalId: String(found.id),
          url: `${base(ctx)}/person/${found.id}`,
          created: false,
        };
      if (ctx.settings.createContacts === false)
        throw new Error('Not in Pipedrive and creation is off.');
      const created = await call<PdPerson>(ctx, '/persons', {
        method: 'POST',
        body: JSON.stringify({
          name: subject.name || subject.phones[0] || subject.emails[0] || 'Unknown',
          email: subject.emails.map((value, i) => ({ value, primary: i === 0, label: 'work' })),
          phone: subject.phones.map((value, i) => ({ value, primary: i === 0, label: 'mobile' })),
        }),
      });
      return {
        externalId: String(created.data.id),
        url: `${base(ctx)}/person/${created.data.id}`,
        created: true,
      };
    },

    async logConversation(ctx, externalId, log) {
      if (ctx.settings.logConversations === 'off') return;
      await call(ctx, '/notes', {
        method: 'POST',
        body: JSON.stringify({
          person_id: Number(externalId),
          content: transcript(log).replace(/\n/g, '<br>'),
        }),
      });
    },

    async pullContacts(ctx, cursor) {
      if (ctx.settings.pullContacts === false) return { contacts: [], cursor };
      const since = cursor ?? new Date(Date.now() - 24 * 3600 * 1000).toISOString();
      // Pipedrive wants "YYYY-MM-DD HH:MM:SS" in UTC.
      const ts = since.slice(0, 19).replace('T', ' ');
      const r = await call<{ item: string; data: PdPerson }[] | null>(
        ctx,
        `/recents?since_timestamp=${encodeURIComponent(ts)}&items=person&limit=200`,
      );
      const contacts: CrmContact[] = (r.data ?? [])
        .filter((x) => x.item === 'person' && x.data)
        .map((x) => ({
          externalId: String(x.data.id),
          url: `${base(ctx)}/person/${x.data.id}`,
          name: x.data.name ?? null,
          company: orgName(x.data),
          emails: values(x.data.email).map((e) => e.toLowerCase()),
          phones: values(x.data.phone),
          updatedAt: x.data.update_time ? `${x.data.update_time.replace(' ', 'T')}Z` : undefined,
        }));
      const last = contacts
        .map((c) => c.updatedAt)
        .filter(Boolean)
        .sort()
        .pop();
      return { contacts, cursor: last ?? since, hasMore: (r.data ?? []).length === 200 };
    },
  },
});
