import { describe, it, expect } from 'vitest';
import {
  addBusinessMinutes,
  computeResponseDue,
  isSlaAtRisk,
  minutesForReply,
  pickAssignee,
  resolveSlaTargets,
  type SlaBusinessHours,
} from '../src/sla-policy.js';

const UTC_9_TO_5: SlaBusinessHours = {
  days: [1, 2, 3, 4, 5],
  startMinutes: 9 * 60,
  endMinutes: 17 * 60,
  timezone: 'UTC',
};

describe('resolveSlaTargets', () => {
  const settings = {
    firstResponseMinutes: 30,
    nextResponseMinutes: 60,
    byPriority: { urgent: { firstResponseMinutes: 5 }, low: { nextResponseMinutes: 240 } },
  };

  it('ignores per-priority targets while policies are off', () => {
    expect(resolveSlaTargets(settings, 'urgent', false)).toEqual({
      firstResponseMinutes: 30,
      nextResponseMinutes: 60,
    });
  });

  it('overrides field by field while policies are on', () => {
    expect(resolveSlaTargets(settings, 'urgent', true)).toEqual({
      firstResponseMinutes: 5,
      nextResponseMinutes: 60,
    });
    expect(resolveSlaTargets(settings, 'low', true)).toEqual({
      firstResponseMinutes: 30,
      nextResponseMinutes: 240,
    });
    expect(resolveSlaTargets(settings, 'normal', true)).toEqual({
      firstResponseMinutes: 30,
      nextResponseMinutes: 60,
    });
  });

  it('treats zero, negative and missing as no target', () => {
    expect(
      resolveSlaTargets({ firstResponseMinutes: 0, nextResponseMinutes: -5 }, 'high', true),
    ).toEqual({
      firstResponseMinutes: undefined,
      nextResponseMinutes: undefined,
    });
    expect(resolveSlaTargets(undefined, 'high', true)).toEqual({
      firstResponseMinutes: undefined,
      nextResponseMinutes: undefined,
    });
  });
});

describe('minutesForReply', () => {
  it('uses the first-response target until the conversation was ever answered', () => {
    expect(minutesForReply({ firstResponseMinutes: 10, nextResponseMinutes: 60 }, false)).toBe(10);
    expect(minutesForReply({ firstResponseMinutes: 10, nextResponseMinutes: 60 }, true)).toBe(60);
  });

  it('falls back to the response target when there is no first-response target', () => {
    expect(minutesForReply({ nextResponseMinutes: 60 }, false)).toBe(60);
    expect(minutesForReply({ firstResponseMinutes: 10 }, true)).toBeUndefined();
  });
});

describe('addBusinessMinutes', () => {
  it('adds plain minutes inside the window', () => {
    // Monday 2026-12-14 10:00 UTC + 30 min.
    const due = addBusinessMinutes(new Date('2026-12-14T10:00:00Z'), 30, UTC_9_TO_5);
    expect(due.toISOString()).toBe('2026-12-14T10:30:00.000Z');
  });

  it('carries what is left of the day over to the next opening', () => {
    // Monday 16:30 + 60 min: 30 today, 30 from Tuesday 09:00.
    const due = addBusinessMinutes(new Date('2026-12-14T16:30:00Z'), 60, UTC_9_TO_5);
    expect(due.toISOString()).toBe('2026-12-15T09:30:00.000Z');
  });

  it('waits out the weekend', () => {
    // Friday 2026-12-18 20:00 → clock starts Monday 09:00.
    const due = addBusinessMinutes(new Date('2026-12-18T20:00:00Z'), 15, UTC_9_TO_5);
    expect(due.toISOString()).toBe('2026-12-21T09:15:00.000Z');
  });

  it('starts at opening time when a message arrives before it', () => {
    const due = addBusinessMinutes(new Date('2026-12-15T06:12:00Z'), 45, UTC_9_TO_5);
    expect(due.toISOString()).toBe('2026-12-15T09:45:00.000Z');
  });

  it('spans several business days', () => {
    // 2 working days (960 min) from Thursday 09:00 → Friday 17:00.
    const due = addBusinessMinutes(new Date('2026-12-17T09:00:00Z'), 960, UTC_9_TO_5);
    expect(due.toISOString()).toBe('2026-12-18T17:00:00.000Z');
  });

  it('reads the wall clock in the configured zone', () => {
    // 09:00–17:00 New York is 14:00–22:00 UTC in December.
    const ny = { ...UTC_9_TO_5, timezone: 'America/New_York' };
    const due = addBusinessMinutes(new Date('2026-12-14T21:30:00Z'), 60, ny);
    expect(due.toISOString()).toBe('2026-12-15T14:30:00.000Z');
  });

  it('falls back to wall time for hours that can never be open', () => {
    const start = new Date('2026-12-19T12:00:00Z');
    const plain = '2026-12-19T12:20:00.000Z';
    expect(addBusinessMinutes(start, 20, { ...UTC_9_TO_5, days: [] }).toISOString()).toBe(plain);
    expect(
      addBusinessMinutes(start, 20, {
        ...UTC_9_TO_5,
        startMinutes: 600,
        endMinutes: 600,
      }).toISOString(),
    ).toBe(plain);
  });
});

describe('computeResponseDue', () => {
  const now = new Date('2026-12-18T20:00:00Z'); // Friday evening

  it('is null without a target', () => {
    expect(computeResponseDue({ now, targets: {}, answeredBefore: false })).toBeNull();
  });

  it('uses wall time without business hours, business time with them', () => {
    const targets = { firstResponseMinutes: 15 };
    expect(computeResponseDue({ now, targets, answeredBefore: false })?.toISOString()).toBe(
      '2026-12-18T20:15:00.000Z',
    );
    expect(
      computeResponseDue({
        now,
        targets,
        answeredBefore: false,
        businessHours: UTC_9_TO_5,
      })?.toISOString(),
    ).toBe('2026-12-21T09:15:00.000Z');
  });
});

describe('isSlaAtRisk', () => {
  const now = new Date('2026-12-14T10:00:00Z');

  it('is true only inside the window before the due time', () => {
    expect(isSlaAtRisk(new Date('2026-12-14T10:10:00Z'), 15, now)).toBe(true);
    expect(isSlaAtRisk('2026-12-14T10:15:00Z', 15, now)).toBe(true);
    expect(isSlaAtRisk(new Date('2026-12-14T10:30:00Z'), 15, now)).toBe(false);
  });

  it('is false once overdue (that is a breach), or with no window', () => {
    expect(isSlaAtRisk(new Date('2026-12-14T09:59:00Z'), 15, now)).toBe(false);
    expect(isSlaAtRisk(new Date('2026-12-14T10:10:00Z'), 0, now)).toBe(false);
    expect(isSlaAtRisk(null, 15, now)).toBe(false);
  });
});

describe('pickAssignee', () => {
  const agents = [
    { id: 'a', name: 'Ana' },
    { id: 'b', name: 'Ben' },
    { id: 'c', name: 'Cy' },
  ];

  it('round robin walks the roster by cursor', () => {
    const picks = [1, 2, 3, 4].map(
      (cursor) => pickAssignee({ agents, strategy: 'round_robin', cursor })?.id,
    );
    expect(picks).toEqual(['a', 'b', 'c', 'a']);
  });

  it('round robin skips people who paused assignments or are at capacity', () => {
    const roster = [agents[0]!, { ...agents[1]!, available: false }, agents[2]!];
    expect(pickAssignee({ agents: roster, strategy: 'round_robin', cursor: 2 })?.id).toBe('c');
    const loads = new Map([['c', 3]]);
    expect(
      pickAssignee({
        agents: roster,
        strategy: 'round_robin',
        cursor: 2,
        loads,
        maxOpenPerAgent: 3,
      })?.id,
    ).toBe('a');
  });

  it('least busy takes the lowest load, roster order breaking ties', () => {
    const loads = new Map([
      ['a', 4],
      ['b', 1],
      ['c', 1],
    ]);
    expect(pickAssignee({ agents, strategy: 'least_busy', loads })?.id).toBe('b');
    expect(pickAssignee({ agents, strategy: 'least_busy', loads, exclude: ['b'] })?.id).toBe('c');
  });

  it('returns null when nobody can take it', () => {
    const loads = new Map([
      ['a', 2],
      ['b', 2],
      ['c', 2],
    ]);
    expect(pickAssignee({ agents, strategy: 'least_busy', loads, maxOpenPerAgent: 2 })).toBeNull();
    expect(
      pickAssignee({ agents, strategy: 'round_robin', cursor: 1, loads, maxOpenPerAgent: 2 }),
    ).toBeNull();
    expect(pickAssignee({ agents: [], strategy: 'round_robin', cursor: 1 })).toBeNull();
  });

  it('ignores a zero or missing cap', () => {
    const loads = new Map([['a', 99]]);
    expect(
      pickAssignee({ agents, strategy: 'round_robin', cursor: 1, loads, maxOpenPerAgent: 0 })?.id,
    ).toBe('a');
  });
});
