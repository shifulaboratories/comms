import {
  definePlugin,
  type Card,
  type CrmContact,
  type PluginContext,
  type Subject,
} from '@comms/plugin-sdk';
import {
  humanize,
  money,
  requestJson,
  shortDate,
  splitName,
  str,
  transcript,
  ApiError,
} from './http.js';

/**
 * Salesforce: Contact/Lead + open opportunities in the sidebar, two-way
 * contact sync, and conversations logged as completed Tasks.
 *
 * Auth is the OAuth 2.0 client-credentials flow on a Connected App (or
 * External Client App) with "Enable Client Credentials Flow" and a run-as
 * user. No refresh token to babysit: Comms mints an access token when it
 * needs one and caches it.
 */
type Settings = {
  instanceUrl?: string;
  clientId?: string;
  clientSecret?: string;
  createContacts?: boolean;
  logConversations?: string;
  pullContacts?: boolean;
};

const API = 'v60.0';

function instance(ctx: PluginContext<Settings>) {
  const raw = str(ctx.settings.instanceUrl).replace(/\/+$/, '');
  if (!raw) throw new Error('Add your My Domain URL (e.g. https://acme.my.salesforce.com).');
  return raw.startsWith('http') ? raw : `https://${raw}`;
}

async function token(ctx: PluginContext<Settings>, fresh = false): Promise<string> {
  if (!fresh) {
    const cached = await ctx.storage.get<string>('accessToken');
    if (cached) return cached;
  }
  const body = new URLSearchParams({
    grant_type: 'client_credentials',
    client_id: str(ctx.settings.clientId),
    client_secret: str(ctx.settings.clientSecret),
  });
  const res = await requestJson<{ access_token: string }>(
    ctx.fetch,
    `${instance(ctx)}/services/oauth2/token`,
    {
      vendor: 'Salesforce',
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body,
    },
  );
  // Session lifetime is an org setting (default 2h); refresh well inside it.
  await ctx.storage.set('accessToken', res.access_token, 50 * 60);
  return res.access_token;
}

async function call<T>(
  ctx: PluginContext<Settings>,
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const go = async (t: string) =>
    requestJson<T>(ctx.fetch, `${instance(ctx)}/services/data/${API}${path}`, {
      vendor: 'Salesforce',
      ...init,
      headers: {
        authorization: `Bearer ${t}`,
        'content-type': 'application/json',
        ...(init.headers ?? {}),
      },
    });
  try {
    return await go(await token(ctx));
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) return go(await token(ctx, true));
    throw err;
  }
}

/** SOSL reserved characters must be backslash-escaped inside FIND {…}. */
export function soslEscape(term: string): string {
  return term.replace(/[?&|!{}[\]()^~*:\\"'+-]/g, (c) => `\\${c}`);
}

export function soqlString(v: string): string {
  return `'${v.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

interface SfRecord {
  Id: string;
  attributes: { type: string };
  [k: string]: unknown;
}

async function find(ctx: PluginContext<Settings>, subject: Subject): Promise<SfRecord | null> {
  // Email: exact SOQL. Phone: SOSL, which normalises phone formats for us.
  for (const email of subject.emails.slice(0, 2)) {
    for (const obj of ['Contact', 'Lead'] as const) {
      const fields =
        obj === 'Contact'
          ? 'Id, Name, Email, Phone, Title, AccountId, Account.Name'
          : 'Id, Name, Email, Phone, Title, Company, Status';
      const q = `SELECT ${fields} FROM ${obj} WHERE Email = ${soqlString(email)} ORDER BY LastModifiedDate DESC LIMIT 1`;
      const r = await call<{ records: SfRecord[] }>(ctx, `/query?q=${encodeURIComponent(q)}`);
      if (r.records[0]) return r.records[0];
    }
  }
  const phone = subject.phones[0];
  if (phone) {
    const digits = phone.replace(/\D/g, '').slice(-10);
    const s = `FIND {${soslEscape(digits)}} IN PHONE FIELDS RETURNING Contact(Id, Name, Email, Phone, Title, AccountId, Account.Name), Lead(Id, Name, Email, Phone, Title, Company, Status) LIMIT 1`;
    const r = await call<{ searchRecords: SfRecord[] }>(ctx, `/search?q=${encodeURIComponent(s)}`);
    if (r.searchRecords[0]) return r.searchRecords[0];
  }
  return null;
}

function recordUrl(ctx: PluginContext<Settings>, type: string, id: string) {
  return `${instance(ctx).replace('.my.salesforce.com', '.lightning.force.com')}/lightning/r/${type}/${id}/view`;
}

export default definePlugin<Settings>({
  manifest: {
    id: 'salesforce',
    name: 'Salesforce',
    version: '1.0.0',
    description:
      'Contact or lead with open opportunities; two-way sync and conversations logged as Tasks.',
    author: 'Comms',
    homepage: 'https://developer.salesforce.com/docs/atlas.en-us.api_rest.meta/api_rest/',
    domain: 'salesforce.com',
    category: 'crm',
    capabilities: ['lookup', 'crm'],
    settings: [
      {
        key: 'instanceUrl',
        label: 'My Domain URL',
        type: 'url',
        required: true,
        placeholder: 'https://acme.my.salesforce.com',
      },
      {
        key: 'clientId',
        label: 'Consumer key',
        type: 'text',
        required: true,
        help: 'From a Connected App with the Client Credentials flow enabled and a run-as user.',
      },
      { key: 'clientSecret', label: 'Consumer secret', type: 'secret', required: true },
      {
        key: 'createContacts',
        label: 'Create Salesforce contacts for new people',
        type: 'boolean',
        default: true,
      },
      {
        key: 'logConversations',
        label: 'Log conversations as Tasks',
        type: 'select',
        default: 'on_close',
        options: [
          { value: 'on_close', label: 'When a conversation is closed' },
          { value: 'off', label: 'Don’t log' },
        ],
      },
      {
        key: 'pullContacts',
        label: 'Update Comms names and companies from Salesforce',
        type: 'boolean',
        default: true,
      },
    ],
  },

  async test(ctx) {
    await token(ctx, true);
    await call(ctx, '/limits');
    return { ok: true, message: `Connected to ${new URL(instance(ctx)).hostname}.` };
  },

  async lookup(ctx, subject) {
    const rec = await find(ctx, subject);
    if (!rec) return { cards: [] };
    const type = rec.attributes.type;
    const account =
      (rec.Account as { Name?: string } | null)?.Name ?? (rec.Company as string | undefined);
    let opps: SfRecord[] = [];
    if (type === 'Contact' && rec.AccountId) {
      const q = `SELECT Id, Name, StageName, Amount, CloseDate, IsClosed, IsWon FROM Opportunity WHERE AccountId = ${soqlString(String(rec.AccountId))} ORDER BY CloseDate DESC LIMIT 5`;
      opps = (
        await call<{ records: SfRecord[] }>(ctx, `/query?q=${encodeURIComponent(q)}`).catch(() => ({
          records: [],
        }))
      ).records;
    }
    const card: Card = {
      title: String(rec.Name ?? 'Salesforce record'),
      subtitle: [rec.Title, account].filter(Boolean).join(' at ') || undefined,
      url: recordUrl(ctx, type, rec.Id),
      badge: {
        label: type === 'Lead' ? `Lead${rec.Status ? ` · ${rec.Status}` : ''}` : 'Contact',
        tone: 'info',
      },
      fields: [
        ...(rec.Email ? [{ label: 'Email', value: String(rec.Email) }] : []),
        ...(rec.Phone ? [{ label: 'Phone', value: String(rec.Phone) }] : []),
      ],
      itemsTitle: opps.length ? 'Opportunities' : undefined,
      items: opps.map((o) => ({
        title: String(o.Name),
        subtitle: [
          String(o.StageName ?? ''),
          o.CloseDate ? `close ${shortDate(String(o.CloseDate))}` : '',
        ]
          .filter(Boolean)
          .join(' · '),
        meta: o.Amount != null ? money(Number(o.Amount), 'USD') : undefined,
        href: recordUrl(ctx, 'Opportunity', o.Id),
        badge: o.IsWon
          ? { label: 'Won', tone: 'success' }
          : o.IsClosed
            ? { label: 'Closed', tone: 'neutral' }
            : undefined,
      })),
    };
    const summary =
      `Salesforce ${type.toLowerCase()}${account ? ` at ${account}` : ''}.` +
      (opps.length
        ? ` Opportunities: ${opps.map((o) => `${o.Name} – ${humanize(String(o.StageName))}`).join('; ')}.`
        : '');
    return { cards: [card], summary };
  },

  crm: {
    async upsertContact(ctx, subject) {
      const rec = await find(ctx, subject);
      if (rec)
        return {
          externalId: rec.Id,
          url: recordUrl(ctx, rec.attributes.type, rec.Id),
          created: false,
        };
      if (ctx.settings.createContacts === false)
        throw new Error('Not in Salesforce and contact creation is off.');
      const { first, last } = splitName(subject.name);
      const created = await call<{ id: string }>(ctx, '/sobjects/Contact', {
        method: 'POST',
        body: JSON.stringify({
          FirstName: first || undefined,
          LastName: last || first || subject.phones[0] || subject.emails[0] || 'Unknown',
          Email: subject.emails[0],
          MobilePhone: subject.phones[0],
          LeadSource: 'iMessage',
        }),
      });
      return { externalId: created.id, url: recordUrl(ctx, 'Contact', created.id), created: true };
    },

    async logConversation(ctx, externalId, log) {
      if (ctx.settings.logConversations === 'off') return;
      await call(ctx, '/sobjects/Task', {
        method: 'POST',
        body: JSON.stringify({
          WhoId: externalId,
          Subject: `iMessage${log.number ? ` #${log.number}` : ''}: ${log.subject}`.slice(0, 255),
          Description: transcript(log).slice(0, 32000),
          Status: 'Completed',
          Priority: 'Normal',
          ActivityDate: log.endedAt.slice(0, 10),
        }),
      });
    },

    async pullContacts(ctx, cursor) {
      if (ctx.settings.pullContacts === false) return { contacts: [], cursor };
      const since = cursor ?? new Date(Date.now() - 24 * 3600 * 1000).toISOString();
      const q = `SELECT Id, Name, Email, Phone, MobilePhone, Account.Name, LastModifiedDate FROM Contact WHERE LastModifiedDate > ${since.replace(/\.\d+Z$/, 'Z')} ORDER BY LastModifiedDate ASC LIMIT 200`;
      const r = await call<{ records: SfRecord[] }>(ctx, `/query?q=${encodeURIComponent(q)}`);
      const contacts: CrmContact[] = r.records.map((c) => ({
        externalId: c.Id,
        url: recordUrl(ctx, 'Contact', c.Id),
        name: (c.Name as string) ?? null,
        company: (c.Account as { Name?: string } | null)?.Name ?? null,
        emails: c.Email ? [String(c.Email).toLowerCase()] : [],
        phones: [c.Phone, c.MobilePhone].map(str).filter(Boolean),
        updatedAt: String(c.LastModifiedDate),
      }));
      const last = contacts[contacts.length - 1]?.updatedAt;
      return {
        contacts,
        cursor: last ? new Date(last).toISOString() : since,
        hasMore: r.records.length === 200,
      };
    },
  },
});
