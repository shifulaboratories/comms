import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { ActionRequest, PluginContext, SettingField } from '@comms/plugin-sdk';
import { str } from './http.js';

/** Pieces shared by the apps that hand out links and hear back about them. */

/** Where a link was made, and by whom (they hear about it, like the assignee does). */
export interface ThreadPointer {
  conversationId: string;
  userId: string | null;
}

const REF_TTL = 180 * 24 * 3600;
export const refKey = (ref: string) => `ref:${ref}`;

/**
 * A short random token that stands for a conversation inside a link. Random
 * rather than the conversation id because whoever opens the link can edit it:
 * a guessable value would let them write into somebody else's thread.
 */
export async function threadRef(
  ctx: PluginContext,
  req: Pick<ActionRequest, 'conversationId' | 'user'>,
): Promise<string | null> {
  if (!req.conversationId) return null;
  const ref = randomBytes(9).toString('base64url');
  await ctx.storage.set(
    refKey(ref),
    { conversationId: req.conversationId, userId: req.user?.id ?? null } satisfies ThreadPointer,
    REF_TTL,
  );
  return ref;
}

export function hmac(secret: string, body: string, encoding: 'hex' | 'base64'): string {
  return createHmac('sha256', secret).update(body, 'utf8').digest(encoding);
}

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Check a `t=…,v1=…` signature (Stripe and Calendly use the same scheme). */
export function verifyTimestamped(
  secret: string,
  body: string,
  header: string | undefined,
  toleranceSeconds = 300,
  now = Date.now(),
): boolean {
  if (!secret || !header) return false;
  let t = '';
  const sigs: string[] = [];
  for (const part of header.split(',')) {
    const i = part.indexOf('=');
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k === 't') t = v;
    else if (k === 'v1') sigs.push(v);
  }
  const at = Number(t);
  if (!t || !Number.isFinite(at) || Math.abs(now / 1000 - at) > toleranceSeconds) return false;
  const expected = hmac(secret, `${t}.${body}`, 'hex');
  return sigs.some((s) => safeEqual(s, expected));
}

export function parseBody<T>(body: string): T {
  try {
    return JSON.parse(body) as T;
  } catch {
    throw new Error('The webhook body was not JSON.');
  }
}

/** "Tue, Dec 30 at 3:00 PM EST", in the customer's own time zone when known. */
export function formatWhen(iso: string, timeZone?: string | null): string {
  const d = new Date(iso);
  const make = (tz: string) =>
    [
      d.toLocaleDateString('en-US', {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        timeZone: tz,
      }),
      d.toLocaleTimeString('en-US', {
        hour: 'numeric',
        minute: '2-digit',
        timeZone: tz,
        timeZoneName: 'short',
      }),
    ]
      .join(' at ')
      // ICU puts a narrow no-break space before AM/PM, which some phones draw as a box.
      .replace(/\u202f/g, ' ');
  try {
    return make(timeZone || 'UTC');
  } catch {
    return make('UTC');
  }
}

export const DEFAULT_REMINDER = 'Reminder: {event} is {when}.';

/** The two settings every booking app has. Off unless an admin picks a time. */
export const REMINDER_SETTINGS: SettingField[] = [
  {
    key: 'remindBefore',
    label: 'Text a reminder',
    type: 'select',
    default: 'off',
    options: [
      { value: 'off', label: 'Off' },
      { value: '15', label: '15 minutes before' },
      { value: '60', label: '1 hour before' },
      { value: '120', label: '2 hours before' },
      { value: '1440', label: '1 day before' },
    ],
    help: 'Sent to the customer from the conversation, by itself. It shows there first and can be cancelled.',
  },
  {
    key: 'reminderText',
    label: 'Reminder text',
    type: 'text',
    placeholder: DEFAULT_REMINDER,
    help: '{event}, {when} and {link} (the meeting link) are filled in.',
  },
];

export function reminderFor(
  settings: { remindBefore?: string; reminderText?: string },
  booking: { event: string; startsAt: string; timeZone?: string | null; link?: string | null },
): { at: string; text: string; expiresAt: string } | null {
  const minutes = Number(settings.remindBefore);
  const start = Date.parse(booking.startsAt);
  if (!Number.isFinite(minutes) || minutes <= 0 || Number.isNaN(start)) return null;
  const values: Record<string, string> = {
    event: booking.event,
    when: formatWhen(booking.startsAt, booking.timeZone),
    link: booking.link ?? '',
  };
  return {
    at: new Date(start - minutes * 60_000).toISOString(),
    // A function, so "$&" in an event name isn't read as a replacement pattern.
    text: (str(settings.reminderText) || DEFAULT_REMINDER)
      .replace(/\{(event|when|link)\}/g, (_, k: string) => values[k] ?? '')
      .trim(),
    expiresAt: new Date(start).toISOString(),
  };
}

/** Add query parameters to a link, assuming https when it was typed without. */
export function withQuery(link: string, params: Record<string, string | null>): string {
  const u = new URL(/^https?:\/\//i.test(link) ? link : `https://${link}`);
  for (const [k, v] of Object.entries(params)) if (v) u.searchParams.set(k, v);
  return u.toString();
}
