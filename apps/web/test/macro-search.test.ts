import { describe, it, expect } from 'vitest';
import { rankMacros } from '../src/lib/macro-search';

const m = (name: string, shortcut: string | null, usageCount = 0, body = '') => ({
  name,
  shortcut,
  usageCount,
  body,
});

const macros = [
  m('Greeting', 'hi', 3, 'Hi there!'),
  m('Refund approved', 'refund', 40, 'Your refund is on the way'),
  m('Refund denied', 'rd', 2),
  m('Shipping delay', 'ship', 10, 'Sorry, the refund team says…'),
  m('History of refunds', null, 0),
];

describe('rankMacros', () => {
  it('opens on the most used macros when nothing is typed', () => {
    expect(rankMacros(macros, '').map((x) => x.name)).toEqual([
      'Refund approved',
      'Shipping delay',
      'Greeting',
      'Refund denied',
      'History of refunds',
    ]);
  });

  it('puts an exact shortcut first, even over a busier macro', () => {
    expect(rankMacros(macros, 'rd')[0]!.name).toBe('Refund denied');
  });

  it('ranks shortcut prefix > name prefix > word prefix > body', () => {
    expect(rankMacros(macros, 'ref').map((x) => x.name)).toEqual([
      'Refund approved', // shortcut prefix
      'Refund denied', // name prefix
      'History of refunds', // word prefix
      'Shipping delay', // body only
    ]);
  });

  it('ignores a leading slash stored on an old shortcut', () => {
    expect(rankMacros([m('Old', '/old')], 'old')).toHaveLength(1);
  });

  it('caps the list', () => {
    const many = Array.from({ length: 20 }, (_, i) => m(`Macro ${i}`, null));
    expect(rankMacros(many, '')).toHaveLength(8);
    expect(rankMacros(many, 'macro', 3)).toHaveLength(3);
  });

  it('returns nothing for no match', () => {
    expect(rankMacros(macros, 'zzz')).toEqual([]);
  });
});
