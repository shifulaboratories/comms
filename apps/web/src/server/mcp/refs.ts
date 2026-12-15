/**
 * Pure helpers shared by the MCP tools: reading the ways a person (or a
 * model quoting a person) refers to things, and shaping results so a model
 * can read them. No server imports, so they are unit-tested directly.
 */

/**
 * How a conversation was named. People say "#1042" or "ticket 1042"; tools
 * hand back ids like "conv_…". Both work everywhere a tool takes a
 * conversationId.
 */
export type ConversationRef = { id: string } | { number: number };

export function parseConversationRef(raw: string): ConversationRef {
  const ref = raw.trim();
  const m = /^(?:#|ticket\s*#?|conversation\s*#?)?\s*(\d{1,9})$/i.exec(ref);
  if (m) return { number: Number(m[1]) };
  return { id: ref };
}

/** The tapbacks iMessage has, by the names BlueBubbles uses. */
export const REACTIONS = ['love', 'like', 'dislike', 'laugh', 'emphasize', 'question'] as const;
export type Reaction = (typeof REACTIONS)[number];

const REACTION_ALIASES: Record<string, Reaction> = {
  love: 'love',
  heart: 'love',
  '❤️': 'love',
  '❤': 'love',
  like: 'like',
  thumbsup: 'like',
  'thumbs up': 'like',
  '👍': 'like',
  dislike: 'dislike',
  thumbsdown: 'dislike',
  'thumbs down': 'dislike',
  '👎': 'dislike',
  laugh: 'laugh',
  haha: 'laugh',
  '😂': 'laugh',
  emphasize: 'emphasize',
  emphasise: 'emphasize',
  exclamation: 'emphasize',
  '!!': 'emphasize',
  '‼️': 'emphasize',
  '‼': 'emphasize',
  question: 'question',
  '?': 'question',
  '❓': 'question',
};

/** A tapback by name or emoji, or null if it isn't one iMessage has. */
export function normalizeReaction(value: string): Reaction | null {
  return REACTION_ALIASES[value.trim().toLowerCase()] ?? null;
}

/**
 * Turn a phone number typed any way into the digits to look for, or null if
 * it isn't phone-shaped. Identities are stored as E.164, so the last digits
 * are what reliably match ("(415) 555-0100" and "+14155550100").
 */
export function phoneDigits(q: string): string | null {
  if (!/^[\d\s()+.-]+$/.test(q.trim())) return null;
  const digits = q.replace(/\D/g, '');
  return digits.length >= 4 ? digits.slice(-10) : null;
}

/** "42s", "7m", "1h 20m" — kept beside the seconds so a model can quote it. */
function duration(seconds: number | null): string | null {
  if (seconds == null) return null;
  if (seconds < 60) return `${seconds}s`;
  const m = Math.round(seconds / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return m % 60 ? `${h}h ${m % 60}m` : `${h}h`;
  const d = Math.floor(h / 24);
  return h % 24 ? `${d}d ${h % 24}h` : `${d}d`;
}

interface ResponseStatsLike {
  asks: number;
  answered: number;
  medianSeconds: number | null;
  p90Seconds: number | null;
  averageSeconds: number | null;
}

function response(s: ResponseStatsLike) {
  return {
    asks: s.asks,
    answered: s.answered,
    median: duration(s.medianSeconds),
    p90: duration(s.p90Seconds),
    average: duration(s.averageSeconds),
    medianSeconds: s.medianSeconds,
  };
}

/** The bits of the Reports page a model needs, with readable durations. */
export interface ReportLike {
  range: { from: string; to: string; days: number; timeZone: string };
  volume: Record<string, number>;
  firstResponse: ResponseStatsLike;
  everyResponse: ResponseStatsLike;
  sla: { tracked: number; breached: number };
  csat: { responses: number; average: number | null };
  ai: {
    replies: number;
    assisted: number;
    untouched: number;
    agent: number;
    wordShare: number;
    triaged: number;
  };
  agents: {
    userId: string;
    name: string;
    replies: number;
    aiAssisted: number;
    medianReplySeconds: number | null;
    closed: number;
  }[];
  daily: { day: string; inbound: number; replies: number; aiAssisted: number }[];
}

export function summarizeReport(r: ReportLike, opts: { daily?: boolean } = {}) {
  const pct = (part: number, whole: number) =>
    whole > 0 ? Math.round((part / whole) * 1000) / 10 : null;
  return {
    range: r.range,
    volume: r.volume,
    firstResponse: response(r.firstResponse),
    everyResponse: response(r.everyResponse),
    sla: {
      tracked: r.sla.tracked,
      breached: r.sla.breached,
      breachedPercent: pct(r.sla.breached, r.sla.tracked),
    },
    csat: r.csat,
    ai: {
      replies: r.ai.replies,
      assisted: r.ai.assisted,
      assistedPercent: pct(r.ai.assisted, r.ai.replies),
      untouched: r.ai.untouched,
      sentByAgents: r.ai.agent,
      wordSharePercent: Math.round(r.ai.wordShare * 1000) / 10,
      triaged: r.ai.triaged,
    },
    teammates: r.agents.map((a) => ({
      id: a.userId,
      name: a.name,
      replies: a.replies,
      aiAssisted: a.aiAssisted,
      medianReply: duration(a.medianReplySeconds),
      closed: a.closed,
    })),
    ...(opts.daily ? { daily: r.daily } : {}),
  };
}

/** The JSON Schema for every conversationId argument. */
export const CONVERSATION_ID = {
  type: 'string',
  description: 'Conversation id (conv_…), or its ticket number like "#1042".',
} as const;
