import { describe, it, expect } from 'vitest';
import {
  normalizeReaction,
  parseConversationRef,
  phoneDigits,
  summarizeReport,
  type ReportLike,
} from '../src/server/mcp/refs';

describe('parseConversationRef', () => {
  it('reads ticket numbers the way people write them', () => {
    expect(parseConversationRef('#1042')).toEqual({ number: 1042 });
    expect(parseConversationRef('1042')).toEqual({ number: 1042 });
    expect(parseConversationRef(' ticket #7 ')).toEqual({ number: 7 });
    expect(parseConversationRef('Conversation 12')).toEqual({ number: 12 });
  });

  it('passes ids through untouched', () => {
    expect(parseConversationRef('conv_abc123')).toEqual({ id: 'conv_abc123' });
    expect(parseConversationRef('#12abc')).toEqual({ id: '#12abc' });
  });
});

describe('normalizeReaction', () => {
  it('accepts names, synonyms and emoji', () => {
    expect(normalizeReaction('love')).toBe('love');
    expect(normalizeReaction('❤️')).toBe('love');
    expect(normalizeReaction('👍')).toBe('like');
    expect(normalizeReaction('Thumbs Up')).toBe('like');
    expect(normalizeReaction('haha')).toBe('laugh');
    expect(normalizeReaction('‼️')).toBe('emphasize');
    expect(normalizeReaction('?')).toBe('question');
  });

  it('rejects what iMessage cannot send', () => {
    expect(normalizeReaction('🔥')).toBeNull();
    expect(normalizeReaction('-love')).toBeNull();
  });
});

describe('phoneDigits', () => {
  it('reduces a typed number to its last ten digits', () => {
    expect(phoneDigits('(415) 555-0100')).toBe('4155550100');
    expect(phoneDigits('+1 415 555 0100')).toBe('4155550100');
    expect(phoneDigits('555-0100')).toBe('5550100');
  });

  it('leaves names and emails alone', () => {
    expect(phoneDigits('dana')).toBeNull();
    expect(phoneDigits('dana@example.com')).toBeNull();
    expect(phoneDigits('12')).toBeNull();
  });
});

describe('summarizeReport', () => {
  const report: ReportLike = {
    range: { from: '2026-12-01', to: '2026-12-08', days: 7, timeZone: 'UTC' },
    volume: { inbound: 40, replies: 30 },
    firstResponse: {
      asks: 20,
      answered: 18,
      medianSeconds: 300,
      p90Seconds: 5400,
      averageSeconds: 45,
    },
    everyResponse: {
      asks: 30,
      answered: 30,
      medianSeconds: null,
      p90Seconds: null,
      averageSeconds: null,
    },
    sla: { tracked: 20, breached: 3 },
    csat: { responses: 4, average: 4.5 },
    ai: { replies: 30, assisted: 12, untouched: 4, agent: 2, wordShare: 0.4321, triaged: 9 },
    agents: [
      {
        userId: 'u1',
        name: 'Dana',
        replies: 20,
        aiAssisted: 8,
        medianReplySeconds: 90000,
        closed: 6,
      },
    ],
    daily: [{ day: '2026-12-01', inbound: 5, replies: 4, aiAssisted: 1 }],
  };

  it('adds readable durations and percentages', () => {
    const s = summarizeReport(report);
    expect(s.firstResponse).toMatchObject({ median: '5m', p90: '1h 30m', average: '45s' });
    expect(s.everyResponse.median).toBeNull();
    expect(s.sla.breachedPercent).toBe(15);
    expect(s.ai).toMatchObject({ assistedPercent: 40, wordSharePercent: 43.2, sentByAgents: 2 });
    expect(s.teammates[0]).toMatchObject({ name: 'Dana', medianReply: '1d 1h' });
  });

  it('leaves the daily series out unless asked', () => {
    expect('daily' in summarizeReport(report)).toBe(false);
    expect(summarizeReport(report, { daily: true }).daily).toHaveLength(1);
  });

  it('does not divide by zero', () => {
    const empty = { ...report, sla: { tracked: 0, breached: 0 }, ai: { ...report.ai, replies: 0 } };
    const s = summarizeReport(empty);
    expect(s.sla.breachedPercent).toBeNull();
    expect(s.ai.assistedPercent).toBeNull();
  });
});
