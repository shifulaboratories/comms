import { afterEach, describe, expect, it } from 'vitest';
import { _resetConfigCache, describeMissingConfig, loadConfig } from '../src/env';

describe('describeMissingConfig', () => {
  it('points Railway users at variable references', () => {
    const msg = describeMissingConfig(['DATABASE_URL'], { RAILWAY_ENVIRONMENT: 'production' });
    expect(msg).toContain('DATABASE_URL is not set');
    expect(msg).toContain('Add a variable reference');
  });

  it('gives Cloudflare users the wrangler commands', () => {
    const msg = describeMissingConfig(['DATABASE_URL', 'REDIS_URL'], {
      COMMS_PLATFORM: 'cloudflare',
    });
    expect(msg).toContain('DATABASE_URL and REDIS_URL are not set');
    expect(msg).toContain('wrangler secret put REDIS_URL');
  });

  it('tells Mac app users to restart, not to set variables', () => {
    const msg = describeMissingConfig(['REDIS_URL'], { COMMS_LOCAL_BLUEBUBBLES_FILE: '/x.json' });
    expect(msg).toContain('Comms for Mac');
    expect(msg).not.toContain('.env');
  });

  it('shows example values everywhere else', () => {
    const msg = describeMissingConfig(['DATABASE_URL'], {});
    expect(msg).toContain('DATABASE_URL=postgresql://');
    expect(msg).toContain('docker compose up');
  });
});

describe('loadConfig appUrlExplicit', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
    _resetConfigCache();
  });

  it('is false when only the localhost fallback is known', () => {
    delete process.env.APP_URL;
    delete process.env.RAILWAY_PUBLIC_DOMAIN;
    _resetConfigCache();
    const cfg = loadConfig();
    expect(cfg.appUrlExplicit).toBe(false);
    expect(cfg.appUrl).toMatch(/^http:\/\/localhost:/);
  });

  it('is true for APP_URL or a Railway domain', () => {
    process.env.APP_URL = 'https://inbox.example.com/';
    _resetConfigCache();
    expect(loadConfig().appUrlExplicit).toBe(true);
    expect(loadConfig().appUrl).toBe('https://inbox.example.com');

    delete process.env.APP_URL;
    process.env.RAILWAY_PUBLIC_DOMAIN = 'comms.up.railway.app';
    _resetConfigCache();
    expect(loadConfig().appUrl).toBe('https://comms.up.railway.app');
    expect(loadConfig().appUrlExplicit).toBe(true);
  });
});
