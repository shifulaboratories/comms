import { describe, it, expect } from 'vitest';
import {
  inviteMessage,
  inviteState,
  joinBaseUrl,
  DESKTOP_DOWNLOADS,
} from '../src/lib/invite-message';

describe('joinBaseUrl', () => {
  it('keeps the address the admin is using', () => {
    expect(joinBaseUrl('https://inbox.acme.com', 'http://office.local:3000')).toBe(
      'https://inbox.acme.com',
    );
    expect(joinBaseUrl('http://office-mac.local:3000/', null)).toBe('http://office-mac.local:3000');
  });

  it('swaps localhost for the Mac’s network address', () => {
    expect(joinBaseUrl('http://localhost:3000', 'http://office-mac.local:3000')).toBe(
      'http://office-mac.local:3000',
    );
    expect(joinBaseUrl('http://127.0.0.1:3001/', 'http://office-mac.local:3001/')).toBe(
      'http://office-mac.local:3001',
    );
  });

  it('keeps localhost when there is nothing better', () => {
    expect(joinBaseUrl('http://localhost:3000', undefined)).toBe('http://localhost:3000');
  });
});

describe('inviteState', () => {
  const now = new Date('2026-12-06T12:00:00Z');
  const later = new Date('2026-12-10T12:00:00Z');
  it('is pending until used, cancelled or out of time', () => {
    expect(inviteState({ acceptedAt: null, revoked: false, expiresAt: later }, now)).toBe(
      'pending',
    );
    expect(inviteState({ acceptedAt: now, revoked: false, expiresAt: later }, now)).toBe(
      'accepted',
    );
    expect(inviteState({ acceptedAt: null, revoked: true, expiresAt: later }, now)).toBe('revoked');
    expect(inviteState({ acceptedAt: null, revoked: false, expiresAt: now }, now)).toBe('expired');
  });
});

describe('inviteMessage', () => {
  it('has every download and the personal link', () => {
    const m = inviteMessage({
      workspace: 'Acme Support',
      link: 'http://office.local:3000/join/abc',
      inviter: 'Sam',
    });
    expect(m).toContain('Sam invited you to Acme Support');
    expect(m).toContain('http://office.local:3000/join/abc');
    for (const url of Object.values(DESKTOP_DOWNLOADS)) expect(m).toContain(url);
  });
});
