import { describe, it, expect } from 'vitest';
import {
  describeMacroActions,
  macroHasActions,
  normalizeMacroShortcut,
  planMacroActions,
  sanitizeMacroActions,
} from '../src/lib/macro-actions';

const conv = { status: 'open', priority: 'normal', assigneeId: null, tagIds: ['t-vip'] };
const NOW = new Date('2026-03-02T10:00:00Z');

describe('planMacroActions', () => {
  it('plans reply + tag + close as one change', () => {
    const plan = planMacroActions(
      { setStatus: 'closed', addTagIds: ['t-billing'], assignToActor: true },
      conv,
      'u-me',
      NOW,
    );
    expect(plan.patch).toEqual({
      status: 'closed',
      closedAt: NOW,
      nextResponseDueAt: null,
      assigneeId: 'u-me',
    });
    expect(plan.addTagIds).toEqual(['t-billing']);
    expect(plan.summary).toEqual(['status → closed', 'assigned to you', 'tagged']);
  });

  it('skips changes that are already true', () => {
    const plan = planMacroActions(
      { setStatus: 'open', setPriority: 'normal', addTagIds: ['t-vip'], assignToUserId: null },
      conv,
      'u-me',
    );
    expect(plan.patch).toEqual({});
    expect(plan.addTagIds).toEqual([]);
    expect(plan.summary).toEqual([]);
  });

  it('lets "whoever applies it" win over a fixed assignee', () => {
    const plan = planMacroActions({ assignToActor: true, assignToUserId: 'u-other' }, conv, 'u-me');
    expect(plan.patch.assigneeId).toBe('u-me');
  });

  it('can unassign', () => {
    const plan = planMacroActions({ assignToUserId: null }, { ...conv, assigneeId: 'u-x' }, 'u-me');
    expect(plan.patch.assigneeId).toBeNull();
    expect(plan.summary).toEqual(['unassigned']);
  });

  it('removes only tags the conversation has, and never one it is also adding', () => {
    const plan = planMacroActions(
      { removeTagIds: ['t-vip', 't-missing', 't-both'], addTagIds: ['t-both'] },
      conv,
      'u-me',
    );
    expect(plan.removeTagIds).toEqual(['t-vip']);
    expect(plan.addTagIds).toEqual(['t-both']);
    expect(plan.summary).toEqual(['tagged', 'untagged']);
  });

  it('keeps the response clock running only when reopening', () => {
    const pending = planMacroActions({ setStatus: 'pending' }, conv, 'u-me');
    expect(pending.patch).toEqual({ status: 'pending', nextResponseDueAt: null });
    const reopen = planMacroActions({ setStatus: 'open' }, { ...conv, status: 'closed' }, 'u-me');
    expect(reopen.patch).toEqual({ status: 'open' });
  });

  it('tolerates a macro with no actions', () => {
    expect(planMacroActions(null, conv, 'u-me').summary).toEqual([]);
  });
});

describe('sanitizeMacroActions', () => {
  it('keeps the known shape and drops everything else', () => {
    expect(
      sanitizeMacroActions({
        setStatus: 'closed',
        setPriority: 'urgent',
        assignToActor: true,
        addTagIds: ['a', 'a', '', 3],
        removeTagIds: ['a', 'b'],
        sendNow: true,
        evil: 'x',
      }),
    ).toEqual({
      setStatus: 'closed',
      setPriority: 'urgent',
      assignToActor: true,
      addTagIds: ['a'],
      removeTagIds: ['b'],
      sendNow: true,
    });
  });

  it('rejects unknown statuses and snooze, which needs a time', () => {
    expect(sanitizeMacroActions({ setStatus: 'deleted' })).toEqual({});
    expect(sanitizeMacroActions({ setStatus: 'snoozed' })).toEqual({});
    expect(sanitizeMacroActions({ setPriority: 'meh' })).toEqual({});
  });

  it('keeps an explicit unassign but not a blank one', () => {
    expect(sanitizeMacroActions({ assignToUserId: null })).toEqual({ assignToUserId: null });
    expect(sanitizeMacroActions({ assignToUserId: '' })).toEqual({});
  });

  it('handles garbage', () => {
    expect(sanitizeMacroActions(null)).toEqual({});
    expect(sanitizeMacroActions('close')).toEqual({});
  });
});

describe('macroHasActions / describeMacroActions', () => {
  it('knows a text-only macro from one that does things', () => {
    expect(macroHasActions({})).toBe(false);
    expect(macroHasActions({ addTagIds: [] })).toBe(false);
    expect(macroHasActions({ assignToUserId: null })).toBe(true);
    expect(macroHasActions({ sendNow: true })).toBe(true);
  });

  it('describes actions with real names when it has them', () => {
    expect(
      describeMacroActions(
        { sendNow: true, setStatus: 'closed', addTagIds: ['t1'], assignToUserId: 'u1' },
        { tags: new Map([['t1', 'billing']]), agents: new Map([['u1', 'Jamie']]) },
      ),
    ).toEqual(['Sends', 'Close', 'Assign to Jamie', '+billing']);
  });

  it('falls back to counts for tags it cannot name', () => {
    expect(describeMacroActions({ addTagIds: ['x', 'y'], removeTagIds: ['z'] })).toEqual([
      'Tag ×2',
      'Untag ×1',
    ]);
  });
});

describe('normalizeMacroShortcut', () => {
  it('makes something the composer can actually match', () => {
    expect(normalizeMacroShortcut('/Refund OK')).toBe('refund-ok');
    expect(normalizeMacroShortcut('//hi!')).toBe('hi');
    expect(normalizeMacroShortcut('  ')).toBeNull();
    expect(normalizeMacroShortcut('/')).toBeNull();
    expect(normalizeMacroShortcut(null)).toBeNull();
  });
});
