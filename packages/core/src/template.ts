/**
 * Macro / auto-reply template rendering.
 *
 * Deliberately tiny: `{{path.to.value}}` lookups against a flat context, with
 * an optional `|fallback` after a pipe. No logic, no loops, no eval — a macro
 * is a message, not a program, and this text is sent to real customers.
 */

export interface TemplateContext {
  contact?: {
    name?: string | null;
    first_name?: string | null;
    last_name?: string | null;
    company?: string | null;
    phone?: string | null;
    email?: string | null;
  };
  agent?: { name?: string | null; first_name?: string | null; email?: string | null };
  ticket?: { number?: number | string | null; status?: string | null };
  inbox?: { name?: string | null };
  org?: { name?: string | null };
  /** Filled by `dateContext()` at render time, in the workspace's time zone. */
  date?: { today?: string | null; weekday?: string | null; tomorrow?: string | null };
  time?: { greeting?: string | null };
}

/**
 * Where the caret lands after the macro is inserted. Renders to nothing, so a
 * macro like "Hi {{contact.first_name}}, {{cursor}}\n\nThanks!" drops the agent
 * straight into the sentence they still have to write.
 */
export const CURSOR_TOKEN = '{{cursor}}';

/** Every variable offered in the macro editor's helper list. */
export const TEMPLATE_VARIABLES = [
  { token: '{{contact.first_name}}', label: "Contact's first name" },
  { token: '{{contact.name}}', label: "Contact's full name" },
  { token: '{{contact.last_name}}', label: "Contact's last name" },
  { token: '{{contact.company}}', label: "Contact's company" },
  { token: '{{contact.email}}', label: "Contact's email" },
  { token: '{{contact.phone}}', label: "Contact's phone" },
  { token: '{{agent.first_name}}', label: 'Your first name' },
  { token: '{{agent.name}}', label: 'Your full name' },
  { token: '{{ticket.number}}', label: 'Ticket number' },
  { token: '{{inbox.name}}', label: 'Inbox / number name' },
  { token: '{{org.name}}', label: 'Workspace name' },
  { token: '{{time.greeting}}', label: 'Good morning / afternoon / evening' },
  { token: '{{date.weekday}}', label: 'Day of the week' },
  { token: '{{date.today}}', label: "Today's date" },
  { token: '{{date.tomorrow}}', label: "Tomorrow's date" },
  { token: CURSOR_TOKEN, label: 'Put the cursor here' },
] as const;

const KNOWN_PATHS = new Set(
  TEMPLATE_VARIABLES.map((v) => v.token.slice(2, -2)).filter((p) => p !== 'cursor'),
);

/** Made-up values for the macro editor's live preview. */
export const SAMPLE_TEMPLATE_CONTEXT: TemplateContext = {
  contact: {
    name: 'Jordan Blake',
    first_name: 'Jordan',
    last_name: 'Blake',
    company: 'Acme',
    phone: '+1 555 010 2030',
    email: 'jordan@acme.com',
  },
  agent: { name: 'Sam Rivera', first_name: 'Sam', email: 'sam@example.com' },
  ticket: { number: 1042, status: 'open' },
  inbox: { name: 'Support' },
  org: { name: 'Your company' },
  date: { today: 'Monday, March 2', weekday: 'Monday', tomorrow: 'Tuesday, March 3' },
  time: { greeting: 'Good morning' },
};

/** Derive a last name from a full name; null for one-word names and handles. */
export function lastNameOf(name: string | null | undefined): string | null {
  if (!firstNameOf(name)) return null;
  const parts = (name ?? '').trim().split(/\s+/);
  return parts.length > 1 ? (parts[parts.length - 1] ?? null) : null;
}

/**
 * Date and time variables for "now" in a time zone. An unknown zone falls back
 * to the server's, which beats failing the whole macro over a setting.
 */
export function dateContext(
  now: Date,
  timeZone?: string | null,
): Pick<TemplateContext, 'date' | 'time'> {
  const fmt = (d: Date, opts: Intl.DateTimeFormatOptions) => {
    try {
      return new Intl.DateTimeFormat('en-US', { ...opts, timeZone: timeZone || undefined }).format(
        d,
      );
    } catch {
      return new Intl.DateTimeFormat('en-US', opts).format(d);
    }
  };
  const day = { weekday: 'long', month: 'long', day: 'numeric' } as const;
  const hour = Number(fmt(now, { hour: 'numeric', hourCycle: 'h23' }));
  const greeting =
    hour < 5 ? 'Hello' : hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  return {
    date: {
      today: fmt(now, day),
      weekday: fmt(now, { weekday: 'long' }),
      tomorrow: fmt(new Date(now.getTime() + 24 * 60 * 60 * 1000), day),
    },
    time: { greeting },
  };
}

/**
 * Variables in the text that no context will ever fill — usually a typo like
 * `{{contact.firstname}}`. The editor warns about these, because they would
 * silently render as the fallback for every customer.
 */
export function unknownTemplateVariables(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(/\{\{\s*([\w.]+)\s*(?:\|[^}]*)?\}\}/g)) {
    const path = m[1]!;
    if (path !== 'cursor' && !KNOWN_PATHS.has(path)) out.add(path);
  }
  return [...out];
}

/** Derive a first name from a full name or a raw handle. */
export function firstNameOf(name: string | null | undefined): string | null {
  const trimmed = (name ?? '').trim();
  if (!trimmed) return null;
  // Don't slice handles into nonsense: anything with no letters is a phone
  // number in some format ("(555) 123-4567" → "(555)"), and emails aren't names.
  if (!/[a-z]/i.test(trimmed) || trimmed.includes('@')) return null;
  return trimmed.split(/\s+/)[0] ?? null;
}

function lookup(ctx: TemplateContext, path: string): string | null {
  const parts = path.split('.');
  let cur: unknown = ctx;
  for (const p of parts) {
    if (cur === null || typeof cur !== 'object') return null;
    if (!Object.prototype.hasOwnProperty.call(cur, p)) return null;
    cur = (cur as Record<string, unknown>)[p];
  }
  if (cur === null || cur === undefined || cur === '') return null;
  return String(cur);
}

/**
 * Render a template. Unresolved variables fall back to the text after `|`, or
 * to `defaultFallback` ('there' — so "Hi {{contact.first_name}}" degrades to
 * "Hi there" rather than "Hi " or "Hi {{contact.first_name}}").
 */
export function renderTemplate(
  template: string,
  ctx: TemplateContext,
  defaultFallback = 'there',
): string {
  return template.replace(/\{\{\s*([\w.]+)\s*(?:\|\s*([^}]*?)\s*)?\}\}/g, (_m, path, fallback) => {
    if (path === 'cursor') return '';
    const value = lookup(ctx, String(path));
    if (value !== null) return value;
    return fallback !== undefined ? String(fallback) : defaultFallback;
  });
}

/** True if the text contains at least one template variable. */
export function hasTemplateVariables(text: string): boolean {
  return /\{\{\s*[\w.]+/.test(text);
}

/**
 * Render, and report where `{{cursor}}` ended up in the output (the first one
 * wins). `cursor` is null when the template has none: the caller then puts the
 * caret at the end, as before.
 */
export function renderTemplateWithCursor(
  template: string,
  ctx: TemplateContext,
  defaultFallback = 'there',
): { text: string; cursor: number | null } {
  const at = template.search(/\{\{\s*cursor\s*\}\}/);
  if (at === -1) return { text: renderTemplate(template, ctx, defaultFallback), cursor: null };
  const before = renderTemplate(template.slice(0, at), ctx, defaultFallback);
  const text = renderTemplate(template, ctx, defaultFallback);
  return { text, cursor: before.length };
}
