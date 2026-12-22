/** Small helpers shared by the built-in apps. */

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Fetch JSON, turning a non-2xx into an ApiError carrying the vendor's own message. */
export async function requestJson<T>(
  f: typeof fetch,
  url: string,
  init: RequestInit & { vendor: string },
): Promise<T> {
  const { vendor, ...rest } = init;
  const res = await f(url, rest);
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  if (!res.ok) {
    throw new ApiError(
      `${vendor} ${res.status}: ${vendorMessage(body) ?? res.statusText}`,
      res.status,
    );
  }
  return body as T;
}

function vendorMessage(body: unknown): string | null {
  if (!body) return null;
  if (typeof body === 'string') return body.slice(0, 200);
  const b = body as Record<string, unknown>;
  const err = b.error as Record<string, unknown> | string | undefined;
  if (typeof err === 'string') return err;
  if (err && typeof err.message === 'string') return err.message;
  if (typeof b.message === 'string') return b.message;
  if (Array.isArray(b.errors) && b.errors[0]) {
    const e = b.errors[0] as Record<string, unknown>;
    if (typeof e.message === 'string') return e.message;
  }
  if (
    Array.isArray(body) &&
    body[0] &&
    typeof (body[0] as { message?: unknown }).message === 'string'
  ) {
    return (body[0] as { message: string }).message; // Salesforce
  }
  return null;
}

export function money(
  amount: number | string | null | undefined,
  currency: string | null | undefined,
  minorUnits = false,
): string {
  if (amount === null || amount === undefined || amount === '') return '—';
  const n = typeof amount === 'string' ? Number(amount) : amount;
  if (!Number.isFinite(n)) return String(amount);
  const value = minorUnits ? n / 100 : n;
  const cur = (currency ?? 'USD').toUpperCase();
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: cur }).format(value);
  } catch {
    return `${value.toFixed(2)} ${cur}`;
  }
}

export function shortDate(iso: string | number | null | undefined): string {
  if (iso === null || iso === undefined || iso === '') return '';
  const d = typeof iso === 'number' ? new Date(iso * 1000) : new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export function humanize(s: string | null | undefined): string {
  if (!s) return '';
  const t = s.replace(/_/g, ' ').toLowerCase();
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** Split "Ada Lovelace" for CRMs that want first/last name. */
export function splitName(name: string | null | undefined): { first: string; last: string } {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { first: '', last: '' };
  if (parts.length === 1) return { first: parts[0]!, last: '' };
  return { first: parts.slice(0, -1).join(' '), last: parts[parts.length - 1]! };
}

const CHANNEL_NAMES: Record<string, string> = {
  imessage: 'iMessage',
  sms: 'SMS',
  whatsapp: 'WhatsApp',
  linkedin: 'LinkedIn',
};

/** Render a conversation log as plain text for a CRM note body. */
export function transcript(
  log: {
    subject: string;
    url: string | null;
    number: number | null;
    channel?: string;
    messages: { at: string; direction: string; author: string; text: string }[];
  },
  max = 60,
): string {
  const lines = log.messages.slice(-max).map((m) => {
    const who = m.direction === 'note' ? `${m.author} (internal note)` : m.author;
    return `[${m.at.slice(0, 16).replace('T', ' ')}] ${who}: ${m.text}`;
  });
  const head = `${CHANNEL_NAMES[log.channel ?? 'imessage'] ?? humanize(log.channel)} conversation${log.number ? ` #${log.number}` : ''}: ${log.subject}`;
  return [head, log.url ? `Open in Comms: ${log.url}` : null, '', ...lines]
    .filter((l) => l !== null)
    .join('\n');
}

/** Plain text as the HTML a CRM's rich-text field expects, with anything a customer typed inert. */
export function textToHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\n/g, '<br>');
}

export function str(v: unknown): string {
  return v === undefined || v === null ? '' : String(v).trim();
}
