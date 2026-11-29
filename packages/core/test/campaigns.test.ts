import { describe, it, expect } from 'vitest';
import {
  classifyConsentKeyword,
  renderCampaignBody,
  nextSendTime,
  OPT_OUT_FOOTER,
} from '../src/campaigns.js';

describe('classifyConsentKeyword', () => {
  it('treats JOIN and its synonyms as consent, exact message only', () => {
    for (const t of ['JOIN', 'join', ' Subscribe ', 'opt in', 'OPT-IN', 'join!']) {
      expect(classifyConsentKeyword(t, { pending: false })).toBe('join');
    }
    expect(classifyConsentKeyword('can I join the call?', { pending: false })).toBeNull();
  });

  it('only counts YES when we just asked', () => {
    expect(classifyConsentKeyword('Yes', { pending: true })).toBe('yes');
    expect(classifyConsentKeyword('yes', { pending: false })).toBeNull();
    expect(classifyConsentKeyword('yes see you then', { pending: true })).toBeNull();
  });

  it('recognises HELP', () => {
    expect(classifyConsentKeyword('HELP', { pending: false })).toBe('help');
    expect(classifyConsentKeyword('help me with my order', { pending: false })).toBeNull();
  });

  it('ignores empty input', () => {
    expect(classifyConsentKeyword(null, { pending: true })).toBeNull();
    expect(classifyConsentKeyword('', { pending: true })).toBeNull();
  });
});

describe('renderCampaignBody', () => {
  it('fills variables and adds the opt-out line', () => {
    expect(
      renderCampaignBody(
        'Hi {{first_name}}, news from {{org}}!',
        { name: 'Jordan Blake', org: 'Acme' },
        true,
      ),
    ).toBe(`Hi Jordan, news from Acme!\n\n${OPT_OUT_FOOTER}`);
  });

  it('never greets someone by their phone number', () => {
    expect(
      renderCampaignBody('Hi {{first_name}}', { name: '+1 (555) 010-2000', org: 'A' }, false),
    ).toBe('Hi there');
  });

  it('does not add a second opt-out line', () => {
    const body = renderCampaignBody('Sale today. Reply STOP to unsubscribe', { org: 'A' }, true);
    expect(body).toBe('Sale today. Reply STOP to unsubscribe');
  });

  it('can omit the footer', () => {
    expect(renderCampaignBody('Hello', { org: 'A' }, false)).toBe('Hello');
  });
});

describe('nextSendTime', () => {
  it('sends immediately inside the window', () => {
    const now = new Date('2026-06-01T15:00:00Z');
    expect(nextSendTime(now, 'UTC')).toBe(now);
  });

  it('waits until 8am after quiet hours start', () => {
    const now = new Date('2026-06-01T22:30:00Z');
    expect(nextSendTime(now, 'UTC').toISOString()).toBe('2026-06-02T08:00:00.000Z');
  });

  it('waits until 8am in the early morning', () => {
    const now = new Date('2026-06-01T05:15:00Z');
    expect(nextSendTime(now, 'UTC').toISOString()).toBe('2026-06-01T08:00:00.000Z');
  });

  it('uses the workspace time zone', () => {
    // 14:00 UTC is 07:00 in Los Angeles (PDT) — an hour before the window.
    const now = new Date('2026-06-01T14:00:00Z');
    expect(nextSendTime(now, 'America/Los_Angeles').toISOString()).toBe('2026-06-01T15:00:00.000Z');
  });

  it('falls back to UTC for an unknown zone', () => {
    const now = new Date('2026-06-01T12:00:00Z');
    expect(nextSendTime(now, 'Not/AZone')).toBe(now);
  });
});
