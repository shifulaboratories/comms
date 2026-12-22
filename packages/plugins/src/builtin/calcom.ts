import { definePlugin, type PluginContext } from '@comms/plugin-sdk';
import { ApiError, requestJson, str } from './http.js';
import {
  REMINDER_SETTINGS,
  formatWhen,
  hmac,
  parseBody,
  reminderFor,
  safeEqual,
  threadRef,
  withQuery,
} from './booking.js';

/**
 * Cal.com, hosted or self-hosted: the same as Calendly. An API key is enough;
 * Comms registers its own webhook.
 */
type Settings = {
  apiKey?: string;
  link?: string;
  apiUrl?: string;
  remindBefore?: string;
  reminderText?: string;
};

const HOOK = 'calcom:webhook';
const TRIGGERS = [
  'BOOKING_CREATED',
  'BOOKING_RESCHEDULED',
  'BOOKING_CANCELLED',
  'BOOKING_REQUESTED',
  'BOOKING_REJECTED',
];

function call<T>(ctx: PluginContext<Settings>, path: string, init: RequestInit = {}) {
  const key = str(ctx.settings.apiKey);
  if (!key) throw new Error('Add a Cal.com API key.');
  const raw = str(ctx.settings.apiUrl) || 'https://api.cal.com';
  const base = (/^https?:\/\//i.test(raw) ? raw : `https://${raw}`).replace(/\/+$/, '');
  return requestJson<T>(ctx.fetch, `${base}/v2${path}`, {
    ...init,
    vendor: 'Cal.com',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
  });
}

interface Payload {
  triggerEvent: string;
  createdAt: string;
  payload: {
    uid?: string;
    rescheduleUid?: string | null;
    title?: string;
    eventTitle?: string | null;
    startTime?: string;
    cancellationReason?: string | null;
    rejectionReason?: string | null;
    metadata?: Record<string, unknown> | null;
    location?: string | null;
    attendees?: {
      name?: string;
      email?: string;
      timeZone?: string;
      phoneNumber?: string | null;
    }[];
    responses?: Record<string, { value?: unknown } | null> | null;
  };
}

export function calcomPhones(p: Payload['payload']): string[] {
  const r = p.responses ?? {};
  const loc = r.location?.value as { value?: string; optionValue?: string } | undefined;
  return [
    ...new Set(
      [
        p.attendees?.[0]?.phoneNumber,
        r.attendeePhoneNumber?.value,
        r.smsReminderNumber?.value,
        r.phone?.value,
        loc?.value === 'phone' ? loc.optionValue : null,
      ]
        .filter((v): v is string => typeof v === 'string')
        .map((v) => v.trim())
        .filter((v) => v.replace(/\D/g, '').length >= 7),
    ),
  ];
}

export default definePlugin<Settings>({
  manifest: {
    id: 'calcom',
    name: 'Cal.com',
    version: '1.0.0',
    description: 'Drop a booking link into a reply and see the booking land in the conversation.',
    author: 'Comms',
    homepage: 'https://cal.com/docs',
    domain: 'cal.com',
    category: 'productivity',
    capabilities: ['actions', 'webhooks'],
    settings: [
      {
        key: 'apiKey',
        label: 'API key',
        type: 'secret',
        required: true,
        placeholder: 'cal_live_…',
        help: 'Cal.com → Settings → Developer → API keys.',
      },
      {
        key: 'link',
        label: 'Booking link',
        type: 'url',
        required: true,
        placeholder: 'https://cal.com/acme/intro',
        help: 'What “Cal.com link” inserts.',
      },
      ...REMINDER_SETTINGS,
      {
        key: 'apiUrl',
        label: 'API address',
        type: 'url',
        placeholder: 'https://api.cal.com',
        help: 'Only for a self-hosted Cal.com.',
      },
    ],
    actions: [
      {
        id: 'booking-link',
        label: 'Cal.com link',
        description: 'Insert a booking link. The booking shows up here.',
        placement: 'composer',
      },
    ],
  },

  async test(ctx) {
    const u = await call<{ data: { username?: string; email?: string } }>(ctx, '/me');
    return { ok: true, message: `Connected as ${u.data.username || u.data.email}.` };
  },

  async runAction(ctx, { conversationId }) {
    const link = str(ctx.settings.link);
    if (!link) throw new Error('Add your booking link in Settings → Admin → Apps → Cal.com.');
    return {
      insertText: withQuery(link, { 'metadata[comms]': await threadRef(ctx, conversationId) }),
    };
  },

  webhooks: {
    async connect(ctx, { url, secret }) {
      const old = await call<{ data: { id: string | number; subscriberUrl: string }[] }>(
        ctx,
        '/webhooks?take=100',
      );
      const previous = await ctx.storage.get<string>(HOOK);
      const stale = new Set(
        old.data.filter((w) => w.subscriberUrl === url).map((w) => String(w.id)),
      );
      if (previous) stale.add(previous);
      for (const id of stale) await remove(ctx, id);
      const made = await call<{ data: { id: string | number } }>(ctx, '/webhooks', {
        method: 'POST',
        body: JSON.stringify({ active: true, subscriberUrl: url, triggers: TRIGGERS, secret }),
      });
      await ctx.storage.set(HOOK, String(made.data.id));
    },
    async disconnect(ctx) {
      const id = await ctx.storage.get<string>(HOOK);
      if (id) await remove(ctx, id);
      await ctx.storage.delete(HOOK);
    },
    verify: (_ctx, req, secret) =>
      Boolean(secret) &&
      safeEqual(req.headers['x-cal-signature-256'] ?? '', hmac(secret, req.body, 'hex')),
    handle(ctx, req) {
      const { triggerEvent, createdAt, payload: p } = parseBody<Payload>(req.body);
      if (!p?.uid || !p.startTime) return []; // Cal.com's "ping test" has neither
      const guest = p.attendees?.[0];
      const name = str(p.eventTitle) || str(p.title) || 'a meeting';
      const who = str(guest?.name) || str(guest?.email) || 'Someone';
      const when = formatWhen(p.startTime, guest?.timeZone);
      const base = {
        dedupeKey: `${triggerEvent}:${p.uid}:${createdAt}`,
        key: p.uid,
        ref: str(p.metadata?.comms) || null,
        emails: guest?.email ? [guest.email.toLowerCase()] : [],
        phones: calcomPhones(p),
      };
      const video = str(p.metadata?.videoCallUrl);
      const reminder = reminderFor(ctx.settings, {
        event: name,
        startsAt: p.startTime,
        timeZone: guest?.timeZone,
        link: video || (/^https?:/.test(str(p.location)) ? str(p.location) : null),
      });
      const because = (r: unknown) => (str(r) ? `: ${str(r)}` : '');
      switch (triggerEvent) {
        case 'BOOKING_CREATED':
          return [{ ...base, text: `${who} booked ${name} for ${when} (Cal.com)`, reminder }];
        case 'BOOKING_RESCHEDULED':
          return [
            {
              ...base,
              previousKey: p.rescheduleUid ?? undefined,
              text: `${name} was moved to ${when} (Cal.com)`,
              reminder,
            },
          ];
        case 'BOOKING_REQUESTED':
          return [
            {
              ...base,
              text: `${who} asked for ${name} on ${when}. Confirm it in Cal.com.`,
            },
          ];
        case 'BOOKING_REJECTED':
          return [
            {
              ...base,
              text: `${name} on ${when} was declined${because(p.rejectionReason)} (Cal.com)`,
              reminder: null,
            },
          ];
        case 'BOOKING_CANCELLED':
          return [
            {
              ...base,
              text: `${name} on ${when} was cancelled${because(p.cancellationReason)} (Cal.com)`,
              reminder: null,
            },
          ];
        default:
          return [];
      }
    },
  },
});

async function remove(ctx: PluginContext<Settings>, id: string) {
  await call(ctx, `/webhooks/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch((err) => {
    if (!(err instanceof ApiError && err.status === 404)) throw err;
  });
}
