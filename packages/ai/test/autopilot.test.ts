import { describe, it, expect } from 'vitest';
import {
  AUTOPILOT_DEFAULTS,
  activeTopics,
  autopilotBlockedReason,
  autopilotUserPrompt,
  chooseAutopilotAction,
  normalizeAutopilotConfig,
  parseAutopilotDecision,
  type AutopilotConfig,
  type AutopilotGateInput,
  type AutopilotTopic,
} from '../src/autopilot.js';

const hours: AutopilotTopic = {
  id: 'hours',
  name: 'Opening hours',
  description: 'When are you open',
  answer: 'Mon–Fri 9–6, closed weekends.',
  mode: 'immediate',
  delayMinutes: 5,
  enabled: true,
};

const config: AutopilotConfig = {
  ...AUTOPILOT_DEFAULTS,
  enabled: true,
  topics: [
    hours,
    { ...hours, id: 'price', name: 'Pricing', mode: 'delay', delayMinutes: 10 },
    { ...hours, id: 'book', name: 'Booking', mode: 'draft' },
    { ...hours, id: 'empty', name: 'Unwritten', answer: '' },
    { ...hours, id: 'off', name: 'Switched off', enabled: false },
  ],
};

/** A thread autopilot may answer, so each test can spoil one thing. */
const ANSWERABLE: AutopilotGateInput = {
  isGroup: false,
  kind: 'person',
  status: 'open',
  muted: false,
  assigned: false,
  optedOut: false,
  lastDirection: 'inbound',
  repliesLastDay: 0,
  insideBusinessHours: true,
};

describe('normalizeAutopilotConfig', () => {
  it('is off with no topics when nothing is stored', () => {
    expect(normalizeAutopilotConfig(undefined)).toEqual(AUTOPILOT_DEFAULTS);
    expect(normalizeAutopilotConfig(null).enabled).toBe(false);
  });

  it('only counts a literal true as on', () => {
    expect(normalizeAutopilotConfig({ enabled: 'yes' }).enabled).toBe(false);
    expect(normalizeAutopilotConfig({ enabled: true }).enabled).toBe(true);
  });

  it('falls back to draft for an unknown mode and clamps the delay', () => {
    const c = normalizeAutopilotConfig({
      topics: [{ id: 'a', name: 'A', answer: 'x', mode: 'yolo', delayMinutes: 99999 }],
    });
    expect(c.topics[0]!.mode).toBe('draft');
    expect(c.topics[0]!.delayMinutes).toBe(24 * 60);
  });

  it('drops topics without an id or name, and duplicates', () => {
    const c = normalizeAutopilotConfig({
      topics: [
        { id: 'a', name: 'A' },
        { id: 'a', name: 'Again' },
        { id: '', name: 'No id' },
        { id: 'b', name: '  ' },
        'junk',
      ],
    });
    expect(c.topics.map((t) => t.id)).toEqual(['a']);
  });

  it('clamps the daily cap and confidence', () => {
    const c = normalizeAutopilotConfig({ maxRepliesPerDay: 0, minConfidence: 7 });
    expect(c.maxRepliesPerDay).toBe(1);
    expect(c.minConfidence).toBe(1);
  });
});

describe('activeTopics', () => {
  it('skips topics that are off or have no notes', () => {
    expect(activeTopics(config).map((t) => t.id)).toEqual(['hours', 'price', 'book']);
  });
});

describe('autopilotBlockedReason', () => {
  it('lets a fresh one-to-one question through', () => {
    expect(autopilotBlockedReason(config, ANSWERABLE)).toBeNull();
  });

  it('does nothing while switched off', () => {
    expect(autopilotBlockedReason({ ...config, enabled: false }, ANSWERABLE)).toMatch(/off/);
  });

  it('does nothing with no usable topics', () => {
    expect(autopilotBlockedReason({ ...config, topics: [] }, ANSWERABLE)).toMatch(/topics/);
  });

  it.each<[string, Partial<AutopilotGateInput>]>([
    ['group chats', { isGroup: true }],
    ['machine senders', { kind: 'automated' }],
    ['2FA codes', { kind: 'otp' }],
    ['closed threads', { status: 'closed' }],
    ['muted threads', { muted: true }],
    ['opted-out contacts', { optedOut: true }],
    ['threads where we spoke last', { lastDirection: 'outbound' }],
    ['threads over the daily cap', { repliesLastDay: 3 }],
  ])('never answers %s', (_, spoil) => {
    expect(autopilotBlockedReason(config, { ...ANSWERABLE, ...spoil })).not.toBeNull();
  });

  it('respects the assigned and business-hours options', () => {
    const assigned = { ...ANSWERABLE, assigned: true };
    expect(autopilotBlockedReason(config, assigned)).toBeNull();
    expect(autopilotBlockedReason({ ...config, onlyUnassigned: true }, assigned)).not.toBeNull();

    expect(autopilotBlockedReason({ ...config, hours: 'outside' }, ANSWERABLE)).not.toBeNull();
    expect(
      autopilotBlockedReason(
        { ...config, hours: 'outside' },
        { ...ANSWERABLE, insideBusinessHours: false },
      ),
    ).toBeNull();
  });
});

describe('chooseAutopilotAction', () => {
  const decide = (topicId: string | null, confidence = 0.95, reply = 'We open at 9.') =>
    chooseAutopilotAction(config, { topicId, confidence, reply, reason: 'r' });

  it('follows each topic rule', () => {
    expect(decide('hours').kind).toBe('send');
    const delayed = decide('price');
    expect(delayed.kind).toBe('schedule');
    expect(delayed.kind === 'schedule' && delayed.delayMs).toBe(10 * 60_000);
    expect(decide('book').kind).toBe('draft');
  });

  it('demotes an unsure answer to a draft', () => {
    expect(decide('hours', 0.5).kind).toBe('draft');
    expect(decide('price', 0.5).kind).toBe('draft');
  });

  it('does nothing without a topic, a usable topic, or a reply', () => {
    expect(decide(null).kind).toBe('none');
    expect(decide('off').kind).toBe('none');
    expect(decide('empty').kind).toBe('none');
    expect(decide('hours', 0.95, '   ').kind).toBe('none');
  });
});

describe('parseAutopilotDecision', () => {
  const topics = activeTopics(config);

  it('treats "none" and unknown ids as no topic', () => {
    expect(parseAutopilotDecision({ topicId: 'none' }, topics).topicId).toBeNull();
    expect(parseAutopilotDecision({ topicId: 'off' }, topics).topicId).toBeNull();
  });

  it('clamps confidence and reads strings from JSON-mode providers', () => {
    expect(parseAutopilotDecision({ topicId: 'hours', confidence: 3 }, topics).confidence).toBe(1);
    expect(parseAutopilotDecision({ topicId: 'hours', confidence: '0.8' }, topics).confidence).toBe(
      0.8,
    );
    expect(parseAutopilotDecision({ topicId: 'hours' }, topics).confidence).toBe(0);
  });

  it('strips quotes around the reply', () => {
    expect(parseAutopilotDecision({ topicId: 'hours', reply: '"Hi!"' }, topics).reply).toBe('Hi!');
  });
});

describe('autopilotUserPrompt', () => {
  it('lists only active topics and includes the shared background', () => {
    const prompt = autopilotUserPrompt({
      config: { ...config, knowledge: 'We are Acme.' },
      messages: [{ id: '1', role: 'contact', author: null, text: 'open sunday?', at: new Date() }],
    });
    expect(prompt).toContain('We are Acme.');
    expect(prompt).toContain('id: hours');
    expect(prompt).not.toContain('id: off');
    expect(prompt).not.toContain('id: empty');
    expect(prompt).toContain('open sunday?');
  });
});

describe('autopilotUserPrompt with app context', () => {
  const messages = [
    { id: '1', role: 'contact' as const, author: null, text: 'where is my order?', at: new Date() },
  ];

  it('includes what connected apps know about the customer', () => {
    const prompt = autopilotUserPrompt({
      config,
      appContext: 'Shopify: order #1042 shipped Nov 27',
      messages,
    });
    expect(prompt).toContain('From connected apps');
    expect(prompt).toContain('order #1042 shipped');
  });

  it('leaves the section out when there is nothing', () => {
    expect(autopilotUserPrompt({ config, appContext: '  ', messages })).not.toContain(
      'From connected apps',
    );
  });
});
