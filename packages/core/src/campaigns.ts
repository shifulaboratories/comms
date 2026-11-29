/**
 * Pure rules for opt-in campaigns: which replies change consent, what a
 * campaign message says, and when it is allowed to arrive.
 *
 * Kept free of I/O so every rule here is unit-tested — these are the parts
 * that would get an agency's number reported if they were wrong.
 */

/**
 * Keywords that grant marketing consent. Exact message only ("JOIN", not
 * "can I join the call"), the same standard carriers apply to STOP.
 */
const JOIN_RE = /^\s*(join|subscribe|opt[\s-]?in)\s*[.!]?\s*$/i;
/** A YES only counts as consent when we just asked for it (double opt-in). */
const YES_RE = /^\s*(yes|y|yes please|yep|yeah)\s*[.!]?\s*$/i;
const HELP_RE = /^\s*(help|info)\s*[.!?]?\s*$/i;

export type ConsentKeyword = 'join' | 'yes' | 'help';

/**
 * Classify an inbound text for the campaign layer. STOP/START stay with the
 * ingest pipeline's carrier-level handling; this only adds the marketing
 * keywords on top.
 */
export function classifyConsentKeyword(
  text: string | null | undefined,
  opts: { pending: boolean },
): ConsentKeyword | null {
  if (!text) return null;
  if (JOIN_RE.test(text)) return 'join';
  if (opts.pending && YES_RE.test(text)) return 'yes';
  if (HELP_RE.test(text)) return 'help';
  return null;
}

export const OPT_OUT_FOOTER = 'Reply STOP to opt out.';

/** The question a double opt-in request asks. */
export function optInRequestText(org: string): string {
  return `${org} would like to send you occasional updates by text. Reply YES to subscribe, or STOP to opt out.`;
}

export function optInConfirmationText(org: string): string {
  return `You're subscribed to updates from ${org}. Reply STOP at any time to opt out, or HELP for help.`;
}

export function helpText(org: string): string {
  return `${org}: reply STOP to stop all messages, or JOIN to subscribe to updates. Message frequency varies.`;
}

/** Fill {{first_name}}, {{name}} and {{org}}, then add the opt-out line. */
export function renderCampaignBody(
  template: string,
  vars: { name?: string | null; org: string },
  includeOptOut: boolean,
): string {
  const full = (vars.name ?? '').trim();
  // A display name that is really a phone number is no name at all.
  const usable = full && !/^[+\d()\-.\s]+$/.test(full) ? full : '';
  const first = usable.split(/\s+/)[0] ?? '';
  let body = template
    .replace(/\{\{\s*first_name\s*\}\}/gi, first || 'there')
    .replace(/\{\{\s*name\s*\}\}/gi, usable || 'there')
    .replace(/\{\{\s*org\s*\}\}/gi, vars.org)
    .trim();
  if (includeOptOut && !/reply\s+stop/i.test(body)) body = `${body}\n\n${OPT_OUT_FOOTER}`;
  return body;
}

/**
 * Campaigns only land between 8am and 9pm in the workspace's time zone —
 * the TCPA quiet-hours window. Returns `now` when inside it, otherwise the
 * next 8am.
 */
export const QUIET_START_HOUR = 21;
export const QUIET_END_HOUR = 8;

function localParts(date: Date, timeZone: string): { hour: number; minute: number } {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour: 'numeric',
      minute: 'numeric',
      hourCycle: 'h23',
    }).formatToParts(date);
    const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? date.getUTCHours());
    const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? date.getUTCMinutes());
    return { hour, minute };
  } catch {
    return { hour: date.getUTCHours(), minute: date.getUTCMinutes() };
  }
}

export function nextSendTime(now: Date, timeZone = 'UTC'): Date {
  const { hour, minute } = localParts(now, timeZone);
  if (hour >= QUIET_END_HOUR && hour < QUIET_START_HOUR) return now;
  // Minutes until 08:00 local, walking forward across midnight when needed.
  const nowMin = hour * 60 + minute;
  const target = QUIET_END_HOUR * 60;
  const wait = nowMin < target ? target - nowMin : 24 * 60 - nowMin + target;
  const next = new Date(now.getTime() + wait * 60_000);
  next.setSeconds(0, 0);
  return next;
}
