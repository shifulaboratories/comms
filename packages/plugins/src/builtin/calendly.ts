import { ActionInputError, definePlugin, type PluginContext } from '@comms/plugin-sdk';
import { ApiError, requestJson, str } from './http.js';
import {
  REMINDER_SETTINGS,
  formatWhen,
  parseBody,
  reminderFor,
  threadRef,
  verifyTimestamped,
  withQuery,
} from './booking.js';

/**
 * Calendly: put a booking link in a reply, and see the booking (or the
 * reschedule, or the cancellation) in the same conversation. Uses a personal
 * access token; Comms registers its own webhook.
 */
type Settings = {
  token?: string;
  link?: string;
  scope?: string;
  remindBefore?: string;
  reminderText?: string;
};

const API = 'https://api.calendly.com';
const HOOK = 'calendly:webhook';

function call<T>(ctx: PluginContext<Settings>, path: string, init: RequestInit = {}) {
  const token = str(ctx.settings.token);
  if (!token) throw new Error('Add a Calendly personal access token.');
  return requestJson<T>(ctx.fetch, path.startsWith('http') ? path : `${API}${path}`, {
    ...init,
    vendor: 'Calendly',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
  });
}

interface Me {
  resource: { uri: string; name: string; scheduling_url: string; current_organization: string };
}
const me = async (ctx: PluginContext<Settings>) => (await call<Me>(ctx, '/users/me')).resource;

interface EventType {
  uri: string;
  name: string;
  scheduling_url: string;
}

/** The parts of an invitee payload we read. */
interface Payload {
  event: string;
  created_at: string;
  payload: {
    uri: string;
    email?: string | null;
    name?: string | null;
    timezone?: string | null;
    text_reminder_number?: string | null;
    rescheduled?: boolean;
    old_invitee?: string | null;
    tracking?: { utm_content?: string | null } | null;
    cancellation?: { reason?: string | null } | null;
    questions_and_answers?: { question: string; answer: string }[];
    scheduled_event?: {
      name?: string | null;
      start_time?: string;
      location?: { join_url?: string | null } | null;
    } | null;
  };
}

/** Phone numbers from the SMS field, and from any answer that is nothing but a number. */
export function calendlyPhones(p: Payload['payload']): string[] {
  const answers = (p.questions_and_answers ?? [])
    .map((q) => str(q.answer))
    .filter((a) => /^\+?[\d\s().-]{8,20}$/.test(a) && a.replace(/\D/g, '').length >= 10);
  return [...new Set([str(p.text_reminder_number), ...answers].filter(Boolean))];
}

export default definePlugin<Settings>({
  manifest: {
    id: 'calendly',
    name: 'Calendly',
    version: '1.0.0',
    description: 'Drop a booking link into a reply and see the booking land in the conversation.',
    author: 'Comms',
    homepage: 'https://developer.calendly.com',
    domain: 'calendly.com',
    category: 'productivity',
    capabilities: ['actions', 'webhooks'],
    settings: [
      {
        key: 'token',
        label: 'Personal access token',
        type: 'secret',
        required: true,
        help: 'Calendly → Integrations & apps → API and webhooks → Personal access tokens.',
      },
      {
        key: 'link',
        label: 'Booking link',
        type: 'url',
        placeholder: 'https://calendly.com/acme/intro',
        help: 'What “Insert booking link” uses. Blank uses your Calendly page.',
      },
      {
        key: 'scope',
        label: 'Show bookings for',
        type: 'select',
        default: 'user',
        options: [
          { value: 'user', label: 'My calendar' },
          { value: 'organization', label: 'Everyone (needs a Calendly admin’s token)' },
        ],
      },
      ...REMINDER_SETTINGS,
    ],
    actions: [
      {
        id: 'booking-link',
        label: 'Insert booking link',
        description: 'Insert a booking link. The booking shows up here.',
        placement: 'composer',
        inputs: [
          {
            key: 'event',
            label: 'Event type',
            type: 'text',
            placeholder: 'Blank for the usual link',
          },
          { key: 'singleUse', label: 'Works for one booking only', type: 'boolean' },
        ],
      },
    ],
  },

  async test(ctx) {
    const u = await me(ctx);
    return { ok: true, message: `Connected as ${u.name}.` };
  },

  async runAction(ctx, req) {
    const { input } = req;
    const wanted = str(input.event).toLowerCase();
    const singleUse = input.singleUse === true || input.singleUse === 'true';
    let link = str(ctx.settings.link);
    let user: Me['resource'] | null = null;
    if (!link || wanted || singleUse) user = await me(ctx);
    if (wanted || singleUse) {
      const types = (
        await call<{ collection: EventType[] }>(
          ctx,
          `/event_types?active=true&count=100&user=${encodeURIComponent(user!.uri)}`,
        )
      ).collection;
      const bare = (u: string) =>
        u
          .replace(/^https?:\/\//i, '')
          .replace(/[?#].*$/, '')
          .replace(/\/$/, '')
          .toLowerCase();
      const type = wanted
        ? (types.find((t) => t.name.toLowerCase() === wanted) ??
          types.find((t) => t.name.toLowerCase().includes(wanted)))
        : types.find((t) => bare(t.scheduling_url) === bare(link));
      if (!type) {
        const names = types.map((t) => t.name).join(', ') || 'none';
        throw new ActionInputError(
          wanted
            ? `No Calendly event type called “${str(input.event)}”. You have: ${names}.`
            : `A one-booking link needs an event type. You have: ${names}.`,
        );
      }
      link = singleUse
        ? (
            await call<{ resource: { booking_url: string } }>(ctx, '/scheduling_links', {
              method: 'POST',
              body: JSON.stringify({
                max_event_count: 1,
                owner: type.uri,
                owner_type: 'EventType',
              }),
            })
          ).resource.booking_url
        : type.scheduling_url;
    }
    return {
      insertText: withQuery(link || user!.scheduling_url, {
        utm_source: 'comms',
        utm_content: await threadRef(ctx, req),
      }),
    };
  },

  webhooks: {
    async connect(ctx, { url, secret }) {
      const u = await me(ctx);
      const scope = ctx.settings.scope === 'organization' ? 'organization' : 'user';
      const owner = {
        organization: u.current_organization,
        ...(scope === 'user' ? { user: u.uri } : {}),
      };
      // Calendly refuses a second subscription for the same address, and an
      // old one signs with a key we may no longer have.
      const old = await call<{ collection: { uri: string; callback_url: string }[] }>(
        ctx,
        `/webhook_subscriptions?${new URLSearchParams({ ...owner, scope, count: '100' })}`,
      );
      const previous = await ctx.storage.get<string>(HOOK);
      const stale = new Set(old.collection.filter((w) => w.callback_url === url).map((w) => w.uri));
      if (previous) stale.add(previous);
      for (const uri of stale) await remove(ctx, uri);
      const made = await call<{ resource: { uri: string } }>(ctx, '/webhook_subscriptions', {
        method: 'POST',
        body: JSON.stringify({
          url,
          events: ['invitee.created', 'invitee.canceled'],
          ...owner,
          scope,
          signing_key: secret,
        }),
      });
      await ctx.storage.set(HOOK, made.resource.uri);
    },
    async disconnect(ctx) {
      const uri = await ctx.storage.get<string>(HOOK);
      if (uri) await remove(ctx, uri);
      await ctx.storage.delete(HOOK);
    },
    verify: (_ctx, req, secret) =>
      verifyTimestamped(secret, req.body, req.headers['calendly-webhook-signature']),
    handle(ctx, req) {
      const { event, payload: p } = parseBody<Payload>(req.body);
      const start = p?.scheduled_event?.start_time;
      if (!p?.uri || !start) return [];
      const name = str(p.scheduled_event?.name) || 'a meeting';
      const who = str(p.name) || str(p.email) || 'Someone';
      const when = formatWhen(start, p.timezone);
      const base = {
        dedupeKey: `${event}:${p.uri}`,
        key: p.uri,
        ref: str(p.tracking?.utm_content) || null,
        emails: p.email ? [p.email.toLowerCase()] : [],
        phones: calendlyPhones(p),
      };
      if (event === 'invitee.created') {
        return [
          {
            ...base,
            previousKey: p.old_invitee ?? undefined,
            text: p.old_invitee
              ? `${who} rescheduled ${name} to ${when} (Calendly)`
              : `${who} booked ${name} for ${when} (Calendly)`,
            reminder: reminderFor(ctx.settings, {
              event: name,
              startsAt: start,
              timeZone: p.timezone,
              link: p.scheduled_event?.location?.join_url,
            }),
          },
        ];
      }
      if (event === 'invitee.canceled') {
        // A reschedule is a cancellation plus a new booking; the new booking
        // tells the story, so this half only clears the old reminder.
        if (p.rescheduled) return [{ ...base, reminder: null }];
        const reason = str(p.cancellation?.reason);
        return [
          {
            ...base,
            text: `${name} on ${when} was cancelled${reason ? `: ${reason}` : ''} (Calendly)`,
            reminder: null,
          },
        ];
      }
      return [];
    },
  },
});

async function remove(ctx: PluginContext<Settings>, uri: string) {
  await call(ctx, uri, { method: 'DELETE' }).catch((err) => {
    if (!(err instanceof ApiError && err.status === 404)) throw err;
  });
}
