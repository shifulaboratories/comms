import { describe, it, expect } from 'vitest';
import { attributeAi } from '../src/ai-attribution.js';

describe('attributeAi', () => {
  it('credits an untouched draft fully', () => {
    const r = attributeAi({
      kind: 'draft',
      aiText: 'Sure, see you at 3!',
      sentText: 'Sure, see you at 3!',
    });
    expect(r).toEqual({ kind: 'draft', share: 1, edited: false });
  });

  it('marks a lightly edited draft as edited with a high share', () => {
    const r = attributeAi({
      kind: 'draft',
      aiText: 'Thanks for waiting, your order ships tomorrow morning.',
      sentText: 'Thanks for waiting! Your order ships tomorrow.',
    });
    expect(r?.edited).toBe(true);
    expect(r!.share).toBeGreaterThan(0.8);
  });

  it('gives little credit when the agent rewrote it', () => {
    const r = attributeAi({
      kind: 'draft',
      aiText: 'We are happy to help with that request today.',
      sentText: 'Call me tomorrow and I will sort it out.',
    });
    expect(r === null || r.share < 0.3).toBe(true);
  });

  it('returns null when nothing survived', () => {
    expect(
      attributeAi({ kind: 'draft', aiText: 'alpha beta', sentText: 'gamma delta' }),
    ).toBeNull();
  });

  it('measures an accepted completion as a share of the message', () => {
    const r = attributeAi({
      kind: 'complete',
      aiText: 'see you then',
      sentText: 'Great, see you then',
    });
    expect(r?.share).toBe(0.75);
    expect(r?.edited).toBe(true);
  });

  it('carries the channel for agent sends', () => {
    const r = attributeAi({ kind: 'agent', aiText: 'Done.', sentText: 'Done.', via: 'mcp' });
    expect(r).toEqual({ kind: 'agent', share: 1, edited: false, via: 'mcp' });
  });
});
