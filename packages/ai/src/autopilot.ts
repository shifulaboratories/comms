import type Anthropic from '@anthropic-ai/sdk';
import { aiStructured } from './client.js';
import type { TranscriptMessage } from './transcript.js';
import { CONTEXT_HEADINGS, formatContext } from './context.js';
import type { ContextInput } from './features.js';

/**
 * Autopilot: the AI answers routine questions on its own, one topic at a time.
 *
 * Off by default, and off for every topic until someone writes that topic
 * down. Each topic carries its own rule for what happens with the answer:
 *
 *  - `draft`     — the reply waits in the composer for a person to send.
 *  - `delay`     — the reply is scheduled; anyone can cancel it, and it is
 *                  dropped if a teammate or the customer writes first.
 *  - `immediate` — the reply goes out as soon as the thread settles.
 *
 * The model is asked two things at once: which topic (if any) the latest
 * message belongs to, and whether the topic's notes fully answer it. Anything
 * that is not clearly covered goes to a human exactly as it would have without
 * autopilot. The whole design leans towards doing nothing.
 */

export type AutopilotMode = 'draft' | 'delay' | 'immediate';

export interface AutopilotTopic {
  id: string;
  /** Short label shown to the team, e.g. "Opening hours". */
  name: string;
  /** Which questions belong here, in plain words. */
  description: string;
  /** The facts and wording the AI may use. The only source of truth it has. */
  answer: string;
  mode: AutopilotMode;
  /** Minutes to wait before sending, for `delay`. */
  delayMinutes: number;
  enabled: boolean;
}

export interface AutopilotConfig {
  /** Master switch. False unless an admin turns it on. */
  enabled: boolean;
  /** Background every topic can use: business name, address, policies. */
  knowledge: string;
  topics: AutopilotTopic[];
  /** Only answer conversations nobody is assigned to. */
  onlyUnassigned: boolean;
  /** When autopilot may act at all, relative to business hours. */
  hours: 'always' | 'outside' | 'inside';
  /** Hard ceiling on autopilot messages per conversation per 24 hours. */
  maxRepliesPerDay: number;
  /** Below this confidence (0–1) the answer becomes a draft whatever the topic says. */
  minConfidence: number;
}

export const AUTOPILOT_SETTING_KEY = 'autopilot';

export const AUTOPILOT_DEFAULTS: AutopilotConfig = {
  enabled: false,
  knowledge: '',
  topics: [],
  onlyUnassigned: false,
  hours: 'always',
  maxRepliesPerDay: 3,
  minConfidence: 0.75,
};

export const AUTOPILOT_LIMITS = {
  topics: 30,
  name: 60,
  description: 600,
  answer: 4000,
  knowledge: 8000,
  maxDelayMinutes: 24 * 60,
  maxRepliesPerDay: 20,
} as const;

const MODES: AutopilotMode[] = ['draft', 'delay', 'immediate'];

function str(v: unknown, max: number): string {
  return typeof v === 'string' ? v.slice(0, max) : '';
}

function clampInt(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

/**
 * Read whatever is stored into a config that is always safe to act on.
 *
 * Stored settings outlive the code that wrote them, and the web form is not
 * the only writer (the API can set settings too). Anything unrecognised falls
 * back to the most cautious value: off, draft, a short delay.
 */
export function normalizeAutopilotConfig(raw: unknown): AutopilotConfig {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const topicsRaw = Array.isArray(r.topics) ? r.topics : [];
  const seen = new Set<string>();
  const topics: AutopilotTopic[] = [];
  for (const t of topicsRaw.slice(0, AUTOPILOT_LIMITS.topics)) {
    if (!t || typeof t !== 'object') continue;
    const o = t as Record<string, unknown>;
    const id = str(o.id, 64).trim();
    const name = str(o.name, AUTOPILOT_LIMITS.name).trim();
    if (!id || !name || seen.has(id)) continue;
    seen.add(id);
    const mode = MODES.includes(o.mode as AutopilotMode) ? (o.mode as AutopilotMode) : 'draft';
    topics.push({
      id,
      name,
      description: str(o.description, AUTOPILOT_LIMITS.description).trim(),
      answer: str(o.answer, AUTOPILOT_LIMITS.answer).trim(),
      mode,
      delayMinutes: clampInt(o.delayMinutes, 1, AUTOPILOT_LIMITS.maxDelayMinutes, 5),
      enabled: o.enabled !== false,
    });
  }
  const hours = r.hours === 'outside' || r.hours === 'inside' ? r.hours : 'always';
  const minConfidence =
    typeof r.minConfidence === 'number' && Number.isFinite(r.minConfidence)
      ? Math.min(1, Math.max(0, r.minConfidence))
      : AUTOPILOT_DEFAULTS.minConfidence;
  return {
    enabled: r.enabled === true,
    knowledge: str(r.knowledge, AUTOPILOT_LIMITS.knowledge).trim(),
    topics,
    onlyUnassigned: r.onlyUnassigned === true,
    hours,
    maxRepliesPerDay: clampInt(
      r.maxRepliesPerDay,
      1,
      AUTOPILOT_LIMITS.maxRepliesPerDay,
      AUTOPILOT_DEFAULTS.maxRepliesPerDay,
    ),
    minConfidence,
  };
}

/** Topics the model may pick from: switched on and actually written. */
export function activeTopics(config: AutopilotConfig): AutopilotTopic[] {
  return config.topics.filter((t) => t.enabled && t.answer.trim().length > 0);
}

// ---- Gate -------------------------------------------------------------------

export interface AutopilotGateInput {
  isGroup: boolean;
  kind: 'person' | 'unknown' | 'automated' | 'otp';
  status: 'open' | 'pending' | 'snoozed' | 'closed';
  muted: boolean;
  assigned: boolean;
  optedOut: boolean;
  lastDirection: 'inbound' | 'outbound' | null;
  /** Autopilot messages already sent or scheduled in this thread in the last 24h. */
  repliesLastDay: number;
  /** Whether it is currently inside business hours. */
  insideBusinessHours: boolean;
}

/**
 * Why autopilot will not act on this thread, or null when it may.
 *
 * Pure and exported so the reasons are testable and the settings tester can
 * show them. Every clause is a case where a wrong automatic answer would cost
 * more than a slow human one.
 */
export function autopilotBlockedReason(
  config: AutopilotConfig,
  c: AutopilotGateInput,
): string | null {
  if (!config.enabled) return 'Autopilot is off.';
  if (activeTopics(config).length === 0) return 'No topics are switched on.';
  // Group chats: whose question is it, and who wanted a bot in the room?
  if (c.isGroup) return 'Group conversations are never answered automatically.';
  if (c.kind === 'automated' || c.kind === 'otp') return 'Machine traffic is never answered.';
  if (c.status === 'closed') return 'The conversation is closed.';
  if (c.muted) return 'The conversation is muted.';
  if (c.optedOut) return 'The contact has opted out.';
  if (c.lastDirection !== 'inbound') return 'The last message was already ours.';
  if (config.onlyUnassigned && c.assigned) return 'Someone is assigned to this conversation.';
  if (config.hours === 'outside' && c.insideBusinessHours) return 'Inside business hours.';
  if (config.hours === 'inside' && !c.insideBusinessHours) return 'Outside business hours.';
  if (c.repliesLastDay >= config.maxRepliesPerDay) {
    return `Already answered ${c.repliesLastDay} times in the last day.`;
  }
  return null;
}

// ---- Decision ---------------------------------------------------------------

export interface AutopilotDecision {
  /** The matched topic, or null when the message is not routine. */
  topicId: string | null;
  /** 0–1: how sure the model is that the notes fully answer the message. */
  confidence: number;
  reply: string;
  /** One line for the team: why it answered, or why it held back. */
  reason: string;
}

export type AutopilotAction =
  | { kind: 'none'; reason: string }
  | { kind: 'draft'; topic: AutopilotTopic; reply: string; reason: string }
  | { kind: 'schedule'; topic: AutopilotTopic; reply: string; delayMs: number; reason: string }
  | { kind: 'send'; topic: AutopilotTopic; reply: string; reason: string };

/**
 * Turn the model's answer into what actually happens.
 *
 * The topic's rule is a ceiling, not a floor: an answer the model is unsure
 * of is demoted to a draft rather than sent, however the topic is set.
 */
export function chooseAutopilotAction(
  config: AutopilotConfig,
  decision: AutopilotDecision,
): AutopilotAction {
  if (!decision.topicId) {
    return { kind: 'none', reason: decision.reason || 'Not a routine question.' };
  }
  const topic = activeTopics(config).find((t) => t.id === decision.topicId);
  if (!topic) return { kind: 'none', reason: 'The model picked a topic that is not switched on.' };
  const reply = decision.reply.trim();
  if (!reply) return { kind: 'none', reason: decision.reason || 'No reply was written.' };

  const reason = decision.reason || topic.name;
  if (topic.mode === 'draft' || decision.confidence < config.minConfidence) {
    return { kind: 'draft', topic, reply, reason };
  }
  if (topic.mode === 'delay') {
    return { kind: 'schedule', topic, reply, delayMs: topic.delayMinutes * 60_000, reason };
  }
  return { kind: 'send', topic, reply, reason };
}

const NONE = 'none';

function decisionTool(topics: AutopilotTopic[]): Anthropic.Tool {
  return {
    name: 'record_autopilot_decision',
    description: 'Record whether the latest customer message can be answered from the notes.',
    input_schema: {
      type: 'object' as const,
      additionalProperties: false,
      properties: {
        topicId: {
          type: 'string',
          enum: [...topics.map((t) => t.id), NONE],
          description: `The topic the latest message belongs to, or "${NONE}".`,
        },
        confidence: {
          type: 'number',
          description:
            'From 0 to 1: how sure you are that the notes FULLY answer the latest message.',
        },
        reply: {
          type: 'string',
          description:
            'The message to send, written only from the notes. Empty when topicId is none.',
        },
        reason: {
          type: 'string',
          description: 'One short sentence for the team: why you answered or held back.',
        },
      },
      required: ['topicId', 'confidence', 'reply', 'reason'],
    },
  };
}

export function autopilotSystemPrompt(): string {
  return [
    'You are the autopilot for a small team that answers customers by text message. You may answer ONLY routine questions that the team has written notes for, and you must stay silent on everything else.',
    `The context starts with today's date. "${CONTEXT_HEADINGS.current}" is the live exchange; reply to the LAST message from the customer. Older sections are background.`,
    `Pick the single topic whose description the latest message belongs to. Choose "${NONE}" when: no topic fits; the message asks several things and any of them is not covered; the customer is upset, complaining, or asks for a person; it concerns their own order, account, payment or anything specific to them that neither the notes nor the "From connected apps" section states; or answering would require a fact, price, date, link or promise that is not written in the notes.`,
    `Write the reply only from the topic notes, the shared background and, for facts about this customer, the "From connected apps" section (live records from the team's store, billing or CRM). Share a customer's own record only with that customer, and only what answers their question. Never invent or estimate. Do not offer anything the notes do not offer. Keep it short and match the register of the thread: plain text, no markdown, no sign-off unless the notes include one.`,
    'Confidence is about whether the notes fully answer the latest message, not about how well you wrote. When in doubt, choose a low number or none.',
  ].join(' ');
}

export function autopilotUserPrompt(input: {
  config: AutopilotConfig;
  /** What the team's installed apps know about this customer (plain text, may be empty). */
  appContext?: string;
  contactName?: string | null;
  messages: TranscriptMessage[];
  now?: Date;
  context?: ContextInput;
}): string {
  const topics = activeTopics(input.config);
  const parts: string[] = [];
  if (input.config.knowledge) {
    parts.push(`Shared background (true for every topic):\n${input.config.knowledge}`);
  }
  parts.push(
    'Topics you may answer:\n' +
      topics
        .map(
          (t) =>
            `- id: ${t.id}\n  name: ${t.name}\n  covers: ${t.description || t.name}\n  notes: ${t.answer.replace(/\n/g, '\n    ')}`,
        )
        .join('\n'),
  );
  if (input.appContext?.trim()) {
    parts.push(`From connected apps (about this customer):\n${input.appContext.trim()}`);
  }
  parts.push(
    formatContext(input.messages, input.contactName, { ...input.context, now: input.now }) ||
      'No messages yet.',
  );
  return parts.join('\n\n');
}

/** Ask the model whether, and how, to answer the latest message. */
export async function decideAutopilot(input: {
  config: AutopilotConfig;
  appContext?: string;
  contactName?: string | null;
  messages: TranscriptMessage[];
  now?: Date;
  context?: ContextInput;
}): Promise<AutopilotDecision> {
  const topics = activeTopics(input.config);
  if (topics.length === 0) {
    return { topicId: null, confidence: 0, reply: '', reason: 'No topics are switched on.' };
  }
  const data = (await aiStructured({
    maxTokens: 900,
    system: autopilotSystemPrompt(),
    user: autopilotUserPrompt(input),
    tool: decisionTool(topics),
  })) as Record<string, unknown>;
  return parseAutopilotDecision(data, topics);
}

/** Read the model's raw output defensively. Anything odd means "do nothing". */
export function parseAutopilotDecision(
  data: Record<string, unknown>,
  topics: AutopilotTopic[],
): AutopilotDecision {
  const rawId = typeof data.topicId === 'string' ? data.topicId.trim() : '';
  const topicId = topics.some((t) => t.id === rawId) ? rawId : null;
  const c = typeof data.confidence === 'number' ? data.confidence : Number(data.confidence);
  const confidence = Number.isFinite(c) ? Math.min(1, Math.max(0, c)) : 0;
  const reply = typeof data.reply === 'string' ? data.reply.trim().slice(0, 2000) : '';
  const reason = typeof data.reason === 'string' ? data.reason.trim().slice(0, 300) : '';
  return {
    topicId,
    confidence,
    // Strip quotes a model sometimes wraps the message in.
    reply: reply.replace(/^["“]+|["”]+$/g, '').trim(),
    reason,
  };
}
