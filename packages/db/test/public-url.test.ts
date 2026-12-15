import { describe, expect, it } from 'vitest';
import {
  isLocalUrl,
  normalizePublicUrl,
  pickPublicUrl,
  shouldRememberDetected,
  type StoredPublicUrl,
} from '../src/public-url';

const saved = (url: string, source: StoredPublicUrl['source']): StoredPublicUrl => ({
  url,
  source,
  savedAt: '2026-12-15T00:00:00Z',
});

describe('normalizePublicUrl', () => {
  it('keeps only the origin', () => {
    expect(normalizePublicUrl('https://inbox.example.com/settings/admin?x=1')).toBe(
      'https://inbox.example.com',
    );
    expect(normalizePublicUrl('http://192.168.1.20:3000/')).toBe('http://192.168.1.20:3000');
  });

  it('assumes https for a bare host, like a browser', () => {
    expect(normalizePublicUrl('  inbox.example.com ')).toBe('https://inbox.example.com');
  });

  it('rejects what is not a web address', () => {
    expect(normalizePublicUrl('')).toBeNull();
    expect(normalizePublicUrl(null)).toBeNull();
    expect(normalizePublicUrl('ftp://example.com')).toBeNull();
    expect(normalizePublicUrl('https://user:pw@example.com')).toBeNull();
    expect(normalizePublicUrl('https://')).toBeNull();
  });
});

describe('isLocalUrl', () => {
  it('spots addresses only this machine can reach', () => {
    expect(isLocalUrl('http://localhost:3000')).toBe(true);
    expect(isLocalUrl('http://127.0.0.1:3000')).toBe(true);
    expect(isLocalUrl('http://[::1]:3000')).toBe(true);
    expect(isLocalUrl('http://192.168.1.20:3000')).toBe(false);
    expect(isLocalUrl('https://comms.acme.workers.dev')).toBe(false);
  });
});

describe('pickPublicUrl', () => {
  const fallback = 'http://localhost:3000';

  it('lets the environment win over anything saved', () => {
    expect(
      pickPublicUrl({
        envUrl: 'https://env.example.com/',
        stored: saved('https://saved.example.com', 'admin'),
        fallback,
      }),
    ).toEqual({ url: 'https://env.example.com', source: 'environment' });
  });

  it('uses the saved address when the environment names none', () => {
    expect(
      pickPublicUrl({
        envUrl: null,
        stored: saved('https://saved.example.com', 'admin'),
        fallback,
      }),
    ).toEqual({ url: 'https://saved.example.com', source: 'admin' });
    expect(
      pickPublicUrl({
        envUrl: null,
        stored: saved('https://seen.example.com', 'detected'),
        fallback,
      }),
    ).toEqual({ url: 'https://seen.example.com', source: 'detected' });
  });

  it('falls back to localhost with nothing else', () => {
    expect(pickPublicUrl({ envUrl: null, stored: null, fallback })).toEqual({
      url: fallback,
      source: 'default',
    });
  });

  it('ignores a corrupt saved value', () => {
    expect(
      pickPublicUrl({ envUrl: null, stored: saved('not a url at all', 'detected'), fallback })
        .source,
    ).toBe('default');
  });
});

describe('shouldRememberDetected', () => {
  it('remembers the first public address', () => {
    expect(shouldRememberDetected(null, 'https://inbox.example.com')).toBe(true);
  });

  it('never remembers localhost', () => {
    expect(shouldRememberDetected(null, 'http://localhost:3000')).toBe(false);
  });

  it("never overrides an admin's choice", () => {
    expect(
      shouldRememberDetected(saved('https://a.example.com', 'admin'), 'https://b.example.com'),
    ).toBe(false);
  });

  it('keeps the first detected address rather than flapping between LAN and tunnel', () => {
    expect(
      shouldRememberDetected(
        saved('https://tunnel.example.com', 'detected'),
        'http://192.168.1.20:3000',
      ),
    ).toBe(false);
  });

  it('prefers a custom domain over Cloudflare’s workers.dev name', () => {
    expect(
      shouldRememberDetected(
        saved('https://comms.acme.workers.dev', 'detected'),
        'https://inbox.acme.com',
      ),
    ).toBe(true);
    expect(
      shouldRememberDetected(
        saved('https://inbox.acme.com', 'detected'),
        'https://comms.acme.workers.dev',
      ),
    ).toBe(false);
  });
});
