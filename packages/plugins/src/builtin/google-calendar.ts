import { createSign } from 'node:crypto';
import { definePlugin, type BusyInterval, type PluginContext } from '@comms/plugin-sdk';
import { requestJson, str } from './http.js';

/**
 * Google Calendar: hide the times the team is already booked from "Offer
 * times". Uses a service account that each calendar is shared with, so there
 * is no redirect to host and nobody signs in; it only ever asks for free/busy,
 * never for what the events are.
 */
type Settings = { serviceAccount?: string; calendars?: string; rule?: string };

const SCOPE = 'https://www.googleapis.com/auth/calendar.freebusy';

interface ServiceAccount {
  client_email: string;
  private_key: string;
}

export function parseServiceAccount(raw: string | undefined): ServiceAccount {
  const text = str(raw);
  if (!text) throw new Error('Add the service account key.');
  let sa: Partial<ServiceAccount>;
  try {
    sa = JSON.parse(text) as Partial<ServiceAccount>;
  } catch {
    throw new Error('The service account key should be the whole JSON file Google gave you.');
  }
  if (!sa.client_email || !sa.private_key) {
    throw new Error('That JSON is not a service account key (no client_email or private_key).');
  }
  return { client_email: sa.client_email, private_key: sa.private_key };
}

export function parseCalendars(raw: string | undefined): string[] {
  return [
    ...new Set(
      str(raw)
        .split(/[\s,;]+/)
        .map((c) => c.trim())
        .filter(Boolean),
    ),
  ];
}

const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');

/** Access tokens last an hour. Kept in memory, not in the database. */
const tokens = new Map<string, { token: string; expires: number }>();

async function accessToken(ctx: PluginContext<Settings>, sa: ServiceAccount): Promise<string> {
  const cacheKey = `${sa.client_email}:${sa.private_key.slice(-80)}`;
  const hit = tokens.get(cacheKey);
  if (hit && hit.expires > Date.now()) return hit.token;
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({
    iss: sa.client_email,
    scope: SCOPE,
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  })}`;
  let signature: string;
  try {
    signature = createSign('RSA-SHA256').update(unsigned).sign(sa.private_key, 'base64url');
  } catch {
    throw new Error('The private key in the service account JSON could not be read.');
  }
  const res = await requestJson<{ access_token: string; expires_in: number }>(
    ctx.fetch,
    'https://oauth2.googleapis.com/token',
    {
      vendor: 'Google',
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: `${unsigned}.${signature}`,
      }).toString(),
    },
  );
  tokens.set(cacheKey, {
    token: res.access_token,
    expires: Date.now() + (res.expires_in - 60) * 1000,
  });
  return res.access_token;
}

type Span = [number, number];

/** Sort and join overlapping spans. */
export function mergeSpans(spans: Span[]): Span[] {
  const out: Span[] = [];
  for (const [s, e] of [...spans].sort((a, b) => a[0] - b[0])) {
    const last = out[out.length - 1];
    if (last && s <= last[1]) last[1] = Math.max(last[1], e);
    else out.push([s, e]);
  }
  return out;
}

/** Times inside both lists. Both must be merged already. */
export function intersectSpans(a: Span[], b: Span[]): Span[] {
  const out: Span[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const s = Math.max(a[i]![0], b[j]![0]);
    const e = Math.min(a[i]![1], b[j]![1]);
    if (s < e) out.push([s, e]);
    if (a[i]![1] < b[j]![1]) i++;
    else j++;
  }
  return out;
}

async function freeBusy(
  ctx: PluginContext<Settings>,
  calendars: string[],
  from: string,
  to: string,
): Promise<Span[][]> {
  const sa = parseServiceAccount(ctx.settings.serviceAccount);
  const token = await accessToken(ctx, sa);
  const res = await requestJson<{
    calendars: Record<
      string,
      { busy?: { start: string; end: string }[]; errors?: { reason: string }[] }
    >;
  }>(ctx.fetch, 'https://www.googleapis.com/calendar/v3/freeBusy', {
    vendor: 'Google Calendar',
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ timeMin: from, timeMax: to, items: calendars.map((id) => ({ id })) }),
  });
  return calendars.map((id) => {
    const cal = res.calendars[id];
    // An unreadable calendar must not pass for an empty one: that would offer
    // a customer a time somebody is already booked.
    if (!cal || cal.errors?.length) {
      const reason = cal?.errors?.[0]?.reason;
      throw new Error(
        !reason || reason === 'notFound'
          ? `Can't see ${id}. Share that calendar with ${sa.client_email} (free/busy is enough).`
          : `Google couldn't read ${id}: ${reason}.`,
      );
    }
    return mergeSpans((cal.busy ?? []).map((b) => [Date.parse(b.start), Date.parse(b.end)]));
  });
}

export default definePlugin<Settings>({
  manifest: {
    id: 'google-calendar',
    name: 'Google Calendar',
    version: '1.0.0',
    description: '“Offer times” skips the times your team is already booked.',
    author: 'Comms',
    homepage: 'https://developers.google.com/workspace/calendar/api',
    domain: 'calendar.google.com',
    category: 'productivity',
    capabilities: ['calendar'],
    settings: [
      {
        key: 'serviceAccount',
        label: 'Service account key (JSON)',
        type: 'secret',
        required: true,
        placeholder: 'Paste the whole file',
        help: 'Google Cloud console → enable the Calendar API → IAM → Service accounts → Keys → Add key → JSON.',
      },
      {
        key: 'calendars',
        label: 'Calendars',
        type: 'text',
        required: true,
        placeholder: 'ada@acme.com, grace@acme.com',
        help: 'Share each one with the service account’s email address, “See only free/busy”.',
      },
      {
        key: 'rule',
        label: 'Offer a time when',
        type: 'select',
        default: 'all',
        options: [
          { value: 'all', label: 'Everyone listed is free' },
          { value: 'any', label: 'At least one person is free' },
          { value: 'me', label: 'The teammate offering it is free' },
        ],
      },
    ],
  },

  async test(ctx) {
    const calendars = parseCalendars(ctx.settings.calendars);
    const now = Date.now();
    await freeBusy(
      ctx,
      calendars,
      new Date(now).toISOString(),
      new Date(now + 24 * 3600_000).toISOString(),
    );
    return {
      ok: true,
      message: `Connected. Reading ${calendars.length} calendar${calendars.length === 1 ? '' : 's'}.`,
    };
  },

  async busy(ctx, { from, to, userEmail }): Promise<BusyInterval[]> {
    let calendars = parseCalendars(ctx.settings.calendars);
    if (ctx.settings.rule === 'me') {
      const mine = calendars.filter((c) => c.toLowerCase() === userEmail?.toLowerCase());
      if (!mine.length) {
        throw new Error(`${userEmail ?? 'Your address'} is not in the list of calendars.`);
      }
      calendars = mine;
    }
    if (!calendars.length) return [];
    const each = await freeBusy(ctx, calendars, from, to);
    const busy =
      ctx.settings.rule === 'any'
        ? each.reduce((a, b) => intersectSpans(a, b))
        : mergeSpans(each.flat());
    return busy.map(([s, e]) => ({
      start: new Date(s).toISOString(),
      end: new Date(e).toISOString(),
    }));
  },
});
