import { describe, it, expect } from 'vitest';
import { detectInstall, updateSteps } from '../src/lib/update-steps';

describe('detectInstall', () => {
  it('trusts what the Mac app and Cloudflare say', () => {
    expect(detectInstall({ COMMS_INSTALL: 'mac' })).toBe('mac');
    expect(detectInstall({ COMMS_INSTALL: 'cloudflare', RAILWAY_ENVIRONMENT: 'x' })).toBe(
      'cloudflare',
    );
  });

  it('spots Railway running the Docker image', () => {
    expect(detectInstall({ COMMS_INSTALL: 'docker', RAILWAY_ENVIRONMENT: 'production' })).toBe(
      'railway',
    );
    expect(detectInstall({ COMMS_INSTALL: 'docker' })).toBe('docker');
  });

  it('falls back to a source install', () => {
    expect(detectInstall({})).toBe('source');
    expect(detectInstall({ COMMS_INSTALL: 'nonsense' })).toBe('source');
  });
});

describe('updateSteps', () => {
  it('gives every install type something to do', () => {
    for (const t of ['mac', 'docker', 'railway', 'cloudflare', 'source'] as const) {
      expect(updateSteps(t).steps.length).toBeGreaterThan(0);
    }
    expect(updateSteps('docker').command).toContain('docker compose pull');
  });
});
