import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { PACKAGE_VERSION, MIN_DESKTOP_VERSION, compareVersions } from '../src/version';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const versionOf = (p: string) =>
  (JSON.parse(readFileSync(join(root, p), 'utf8')) as { version: string }).version;

describe('PACKAGE_VERSION', () => {
  it('matches the root package.json and the team app', () => {
    // Bump these together when cutting a release (the release tag must match too).
    expect(PACKAGE_VERSION).toBe(versionOf('package.json'));
    expect(PACKAGE_VERSION).toBe(versionOf('apps/desktop/package.json'));
  });

  it('never asks for a team app newer than this release', () => {
    expect(compareVersions(MIN_DESKTOP_VERSION, PACKAGE_VERSION)).toBeLessThanOrEqual(0);
  });
});

describe('compareVersions', () => {
  it('orders numerically, not as text', () => {
    expect(compareVersions('0.10.0', '0.9.3')).toBeGreaterThan(0);
    expect(compareVersions('1.0.0', '1.0')).toBe(0);
    expect(compareVersions('v1.2.3', '1.2.3')).toBe(0);
    expect(compareVersions('1.2.3', '1.2.4')).toBeLessThan(0);
  });

  it('puts a pre-release below its release', () => {
    expect(compareVersions('1.0.0-rc.1', '1.0.0')).toBeLessThan(0);
    expect(compareVersions('1.0.0', '1.0.0-rc.1')).toBeGreaterThan(0);
    expect(compareVersions('1.0.0-rc.1', '1.0.0-rc.2')).toBeLessThan(0);
  });
});
