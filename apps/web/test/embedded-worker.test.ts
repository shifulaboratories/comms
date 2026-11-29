import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { backoffMs, findWorkerEntry, workerMode } from '../src/server/embedded-worker';

describe('workerMode', () => {
  it('embeds by default in production only', () => {
    expect(workerMode({ NODE_ENV: 'production' } as NodeJS.ProcessEnv)).toBe('embedded');
    expect(workerMode({ NODE_ENV: 'development' } as NodeJS.ProcessEnv)).toBe('separate');
  });
  it('honours COMMS_WORKER either way', () => {
    expect(
      workerMode({ NODE_ENV: 'production', COMMS_WORKER: 'separate' } as NodeJS.ProcessEnv),
    ).toBe('separate');
    expect(workerMode({ NODE_ENV: 'production', COMMS_WORKER: ' OFF ' } as NodeJS.ProcessEnv)).toBe(
      'separate',
    );
    expect(
      workerMode({ NODE_ENV: 'development', COMMS_WORKER: 'embedded' } as NodeJS.ProcessEnv),
    ).toBe('embedded');
  });
});

describe('backoffMs', () => {
  it('doubles from one second and caps at a minute', () => {
    expect(backoffMs(0)).toBe(1000);
    expect(backoffMs(3)).toBe(8000);
    expect(backoffMs(20)).toBe(60_000);
  });
});

describe('findWorkerEntry', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'comms-'));
  mkdirSync(path.join(root, 'apps/worker/dist'), { recursive: true });
  mkdirSync(path.join(root, 'apps/web'), { recursive: true });
  const entry = path.join(root, 'apps/worker/dist/index.js');
  writeFileSync(entry, '');
  it('finds the built worker from apps/web or the repo root', () => {
    expect(findWorkerEntry(path.join(root, 'apps/web'))).toBe(entry);
    expect(findWorkerEntry(root)).toBe(entry);
  });
  it('returns null when it is not built', () => {
    expect(findWorkerEntry(tmpdir())).toBeNull();
  });
});
