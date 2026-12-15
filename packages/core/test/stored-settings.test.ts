import { afterEach, describe, expect, it } from 'vitest';
import {
  cleanStoredSettings,
  decodeStoredSettings,
  effectiveEnv,
  encodeStoredSettings,
  getStoredSettings,
  mergeStoredSettings,
  missingForGroup,
  setStoredSettings,
  storedSettingSource,
  storedSettingsVersion,
  validateStoredSettings,
} from '../src/stored-settings';
import { _resetConfigCache, loadConfig } from '../src/env';

const SECRET = 'a-test-app-secret-of-decent-length';

afterEach(() => {
  setStoredSettings({});
  _resetConfigCache();
});

describe('effectiveEnv', () => {
  it('fills only unset variables from saved settings', () => {
    const env = { S3_BUCKET: 'from-env', S3_ENDPOINT: '  ' };
    const out = effectiveEnv(env, { S3_BUCKET: 'saved', S3_ENDPOINT: 'https://r2.example.com' });
    expect(out.S3_BUCKET).toBe('from-env');
    expect(out.S3_ENDPOINT).toBe('https://r2.example.com');
  });

  it('never fills keys that are not app-editable', () => {
    const out = effectiveEnv({}, { DATABASE_URL: 'postgres://x' } as never);
    expect(out.DATABASE_URL).toBeUndefined();
  });

  it('reports where each value comes from', () => {
    expect(storedSettingSource('GITHUB_ID', { GITHUB_ID: 'x' }, { GITHUB_ID: 'y' })).toBe(
      'environment',
    );
    expect(storedSettingSource('GITHUB_ID', {}, { GITHUB_ID: 'y' })).toBe('app');
    expect(storedSettingSource('GITHUB_ID', {}, {})).toBeNull();
  });
});

describe('encode / decode', () => {
  it('encrypts secrets and leaves plain values readable', () => {
    const encoded = encodeStoredSettings(
      { S3_BUCKET: 'comms', S3_SECRET_ACCESS_KEY: 'shh' },
      SECRET,
    );
    expect(encoded.S3_BUCKET).toBe('comms');
    expect(encoded.S3_SECRET_ACCESS_KEY).not.toContain('shh');
    expect(decodeStoredSettings(encoded, SECRET)).toEqual({
      S3_BUCKET: 'comms',
      S3_SECRET_ACCESS_KEY: 'shh',
    });
  });

  it('drops a secret that no longer decrypts instead of using garbage', () => {
    const encoded = encodeStoredSettings({ GITHUB_SECRET: 'shh', GITHUB_ID: 'id' }, SECRET);
    expect(decodeStoredSettings(encoded, 'a-different-secret-entirely')).toEqual({
      GITHUB_ID: 'id',
    });
  });

  it('ignores junk in the database row', () => {
    expect(cleanStoredSettings({ S3_BUCKET: 5, NOPE: 'x', S3_REGION: ' ' } as never)).toEqual({});
    expect(decodeStoredSettings(null, SECRET)).toEqual({});
  });
});

describe('mergeStoredSettings', () => {
  it('sets, clears, and keeps a secret left blank', () => {
    const current = { GOOGLE_CLIENT_ID: 'old', GOOGLE_CLIENT_SECRET: 'keep-me' };
    expect(
      mergeStoredSettings(current, { GOOGLE_CLIENT_ID: ' new ', GOOGLE_CLIENT_SECRET: undefined }),
    ).toEqual({ GOOGLE_CLIENT_ID: 'new', GOOGLE_CLIENT_SECRET: 'keep-me' });
    expect(
      mergeStoredSettings(current, { GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '' }),
    ).toEqual({});
  });
});

describe('validateStoredSettings', () => {
  it('names the bad field in plain words', () => {
    const errors = validateStoredSettings({
      S3_ENDPOINT: 'r2.example.com',
      EMBEDDINGS_DIMENSIONS: 'lots',
      S3_FORCE_PATH_STYLE: 'yes',
      S3_BUCKET: 'a',
      TRANSCRIPTION_BASE_URL: 'https://api.groq.com/openai/v1',
      GITHUB_ID: '',
    });
    expect(Object.keys(errors).sort()).toEqual([
      'EMBEDDINGS_DIMENSIONS',
      'S3_BUCKET',
      'S3_ENDPOINT',
      'S3_FORCE_PATH_STYLE',
    ]);
    expect(errors.S3_ENDPOINT).toContain('https://');
  });
});

describe('missingForGroup', () => {
  it('counts what the environment already provides', () => {
    expect(missingForGroup('google', { GOOGLE_CLIENT_ID: 'id' }, {})).toEqual([
      'GOOGLE_CLIENT_SECRET',
    ]);
    expect(
      missingForGroup('google', { GOOGLE_CLIENT_ID: 'id' }, { GOOGLE_CLIENT_SECRET: 's' }),
    ).toEqual([]);
    expect(missingForGroup('storage', {}, {})).toHaveLength(4);
  });
});

describe('loadConfig with saved settings', () => {
  it('turns features on without touching the environment, and rebuilds on change', () => {
    for (const k of [
      'S3_ENDPOINT',
      'S3_BUCKET',
      'S3_ACCESS_KEY_ID',
      'S3_SECRET_ACCESS_KEY',
      'STORAGE_DIR',
      'GITHUB_ID',
      'GITHUB_SECRET',
      'TRANSCRIPTION_API_KEY',
    ]) {
      delete process.env[k];
    }
    _resetConfigCache();
    expect(loadConfig().storageDriver).toBeNull();
    expect(loadConfig().githubSignIn).toBe(false);

    const before = storedSettingsVersion();
    setStoredSettings({
      S3_ENDPOINT: 'https://r2.example.com',
      S3_BUCKET: 'comms',
      S3_ACCESS_KEY_ID: 'id',
      S3_SECRET_ACCESS_KEY: 'secret',
      GITHUB_ID: 'gh',
      GITHUB_SECRET: 'ghs',
      TRANSCRIPTION_API_KEY: 'groq',
    });
    expect(storedSettingsVersion()).toBe(before + 1);
    const cfg = loadConfig();
    expect(cfg.storageDriver).toBe('s3');
    expect(cfg.githubSignIn).toBe(true);
    expect(cfg.transcriptionEnabled).toBe(true);
    expect(getStoredSettings().S3_BUCKET).toBe('comms');

    // Saving the same values again is not a change.
    setStoredSettings({ ...getStoredSettings() });
    expect(storedSettingsVersion()).toBe(before + 1);

    setStoredSettings({});
    expect(loadConfig().storageDriver).toBeNull();
  });
});
