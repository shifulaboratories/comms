import { describe, it, expect } from 'vitest';
import { matchesLabel } from '../src/lib/palette-match';

describe('matchesLabel', () => {
  it('matches word prefixes in any order', () => {
    expect(matchesLabel('Assign to Jamie Fox', 'as ja')).toBe(true);
    expect(matchesLabel('Assign to Jamie Fox', 'fox assign')).toBe(true);
    expect(matchesLabel('Priority: Urgent', 'pri urg')).toBe(true);
  });

  it('keeps plain substring matches', () => {
    expect(matchesLabel('Go to Inbox', 'nbo')).toBe(true);
  });

  it('needs every word to land', () => {
    expect(matchesLabel('Assign to Jamie', 'as zed')).toBe(false);
  });

  it('matches everything on an empty query', () => {
    expect(matchesLabel('Anything', '  ')).toBe(true);
  });
});
