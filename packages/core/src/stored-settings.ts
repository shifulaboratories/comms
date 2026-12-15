import { decryptSecret, encryptSecret } from './crypto.js';

/**
 * Settings an admin can enter in the app instead of the environment: file
 * storage (S3), Google/GitHub sign-in, voice-memo transcription and AI memory
 * embeddings.
 *
 * They are stored in the database (secrets encrypted with the app secret) and
 * loaded into this process by the web app and the worker. The environment
 * always wins: a variable that is set is used as is, and the app shows it as
 * "set by the environment". Only unset variables are filled from here, so an
 * existing deployment behaves exactly as before.
 *
 * The loaded values live on globalThis, not in this module, because Next.js
 * bundles instrumentation, route handlers and the embedded worker separately:
 * each gets its own copy of this module but they share one process.
 */

export const STORED_SETTING_KEYS = [
  'S3_ENDPOINT',
  'S3_REGION',
  'S3_BUCKET',
  'S3_ACCESS_KEY_ID',
  'S3_SECRET_ACCESS_KEY',
  'S3_FORCE_PATH_STYLE',
  'GOOGLE_CLIENT_ID',
  'GOOGLE_CLIENT_SECRET',
  'GITHUB_ID',
  'GITHUB_SECRET',
  'TRANSCRIPTION_API_KEY',
  'TRANSCRIPTION_BASE_URL',
  'TRANSCRIPTION_MODEL',
  'EMBEDDINGS_API_KEY',
  'EMBEDDINGS_BASE_URL',
  'EMBEDDINGS_MODEL',
  'EMBEDDINGS_DIMENSIONS',
] as const;

export type StoredSettingKey = (typeof STORED_SETTING_KEYS)[number];
export type StoredSettings = Partial<Record<StoredSettingKey, string>>;

/** Never sent back to a browser; encrypted at rest. */
export const SECRET_SETTING_KEYS: ReadonlySet<StoredSettingKey> = new Set([
  'S3_SECRET_ACCESS_KEY',
  'GOOGLE_CLIENT_SECRET',
  'GITHUB_SECRET',
  'TRANSCRIPTION_API_KEY',
  'EMBEDDINGS_API_KEY',
]);

const KEYS = new Set<string>(STORED_SETTING_KEYS);

interface Slot {
  values: StoredSettings;
  version: number;
}

const SLOT = Symbol.for('comms.storedSettings');

function slot(): Slot {
  const g = globalThis as unknown as Record<symbol, Slot | undefined>;
  return (g[SLOT] ??= { values: {}, version: 0 });
}

/** Keep only known keys with a non-empty value. */
export function cleanStoredSettings(
  input: Record<string, unknown> | null | undefined,
): StoredSettings {
  const out: StoredSettings = {};
  if (!input) return out;
  for (const [k, v] of Object.entries(input)) {
    if (!KEYS.has(k) || typeof v !== 'string') continue;
    const trimmed = v.trim();
    if (trimmed) out[k as StoredSettingKey] = trimmed;
  }
  return out;
}

/** Replace what this process uses. Cheap when nothing changed. */
export function setStoredSettings(values: StoredSettings): void {
  const s = slot();
  const next = cleanStoredSettings(values);
  if (JSON.stringify(next) === JSON.stringify(s.values)) return;
  s.values = next;
  s.version++;
}

export function getStoredSettings(): StoredSettings {
  return { ...slot().values };
}

/** Bumps whenever the loaded values change, so caches know to rebuild. */
export function storedSettingsVersion(): number {
  return slot().version;
}

function isSet(v: string | undefined): v is string {
  return typeof v === 'string' && v.trim() !== '';
}

/**
 * The environment as Comms sees it: real variables, with unset ones filled
 * from the stored settings.
 */
export function effectiveEnv(
  env: Record<string, string | undefined> = process.env,
  stored: StoredSettings = slot().values,
): Record<string, string | undefined> {
  const out = { ...env };
  for (const key of STORED_SETTING_KEYS) {
    if (!isSet(env[key]) && isSet(stored[key])) out[key] = stored[key];
  }
  return out;
}

/** Where a setting's value comes from. */
export function storedSettingSource(
  key: StoredSettingKey,
  env: Record<string, string | undefined> = process.env,
  stored: StoredSettings = slot().values,
): 'environment' | 'app' | null {
  if (isSet(env[key])) return 'environment';
  if (isSet(stored[key])) return 'app';
  return null;
}

/** Encrypt the secret ones for the database. */
export function encodeStoredSettings(values: StoredSettings, appSecret: string): StoredSettings {
  const out: StoredSettings = {};
  for (const [k, v] of Object.entries(cleanStoredSettings(values))) {
    const key = k as StoredSettingKey;
    out[key] = SECRET_SETTING_KEYS.has(key) ? encryptSecret(v, appSecret) : v;
  }
  return out;
}

/**
 * Decrypt what the database holds. A secret that no longer decrypts (the app
 * secret changed) is dropped rather than used as garbage.
 */
export function decodeStoredSettings(raw: unknown, appSecret: string): StoredSettings {
  const clean = cleanStoredSettings(raw as Record<string, unknown>);
  const out: StoredSettings = {};
  for (const [k, v] of Object.entries(clean)) {
    const key = k as StoredSettingKey;
    if (!SECRET_SETTING_KEYS.has(key)) {
      out[key] = v;
      continue;
    }
    try {
      out[key] = decryptSecret(v, appSecret);
    } catch {
      /* unreadable: treat as unset */
    }
  }
  return out;
}

/**
 * Merge a change into what is saved. For each key in `patch`: a string sets
 * it, an empty string clears it, and `undefined` (a secret field left blank
 * in the form) keeps what is there.
 */
export function mergeStoredSettings(
  current: StoredSettings,
  patch: Partial<Record<StoredSettingKey, string | undefined>>,
): StoredSettings {
  const next: StoredSettings = { ...current };
  for (const [k, v] of Object.entries(patch)) {
    if (!KEYS.has(k) || v === undefined) continue;
    const key = k as StoredSettingKey;
    const trimmed = v.trim();
    if (trimmed) next[key] = trimmed;
    else delete next[key];
  }
  return next;
}

const URL_KEYS: ReadonlySet<StoredSettingKey> = new Set([
  'S3_ENDPOINT',
  'TRANSCRIPTION_BASE_URL',
  'EMBEDDINGS_BASE_URL',
]);

/**
 * Check a change before saving it. Returns a message per bad field, in words
 * an admin can act on. Empty strings (clearing) and undefined (keep) pass.
 */
export function validateStoredSettings(
  patch: Partial<Record<StoredSettingKey, string | undefined>>,
): Partial<Record<StoredSettingKey, string>> {
  const errors: Partial<Record<StoredSettingKey, string>> = {};
  for (const [k, v] of Object.entries(patch)) {
    const key = k as StoredSettingKey;
    const value = v?.trim();
    if (!value) continue;
    if (URL_KEYS.has(key)) {
      let ok = false;
      try {
        const u = new URL(value);
        ok = u.protocol === 'https:' || u.protocol === 'http:';
      } catch {
        ok = false;
      }
      if (!ok) errors[key] = 'Enter the full address, starting with https://';
    }
    if (key === 'EMBEDDINGS_DIMENSIONS' && !/^\d+$/.test(value)) {
      errors[key] = 'A whole number, like 512. Leave empty for the model default.';
    }
    if (key === 'S3_FORCE_PATH_STYLE' && value !== 'true' && value !== 'false') {
      errors[key] = 'Must be true or false.';
    }
    if (key === 'S3_BUCKET' && !/^[a-z0-9][a-z0-9.\-_]{1,62}$/i.test(value)) {
      errors[key] = "That isn't a valid bucket name.";
    }
  }
  return errors;
}

/** Groups that must be filled in together to do anything. */
export const STORED_SETTING_GROUPS = {
  storage: ['S3_ENDPOINT', 'S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'],
  google: ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'],
  github: ['GITHUB_ID', 'GITHUB_SECRET'],
  transcription: ['TRANSCRIPTION_API_KEY'],
  embeddings: ['EMBEDDINGS_API_KEY'],
} as const satisfies Record<string, readonly StoredSettingKey[]>;

export type StoredSettingGroup = keyof typeof STORED_SETTING_GROUPS;

/** Required keys of a group still missing once `values` are combined with the environment. */
export function missingForGroup(
  group: StoredSettingGroup,
  values: StoredSettings,
  env: Record<string, string | undefined> = process.env,
): StoredSettingKey[] {
  const merged = effectiveEnv(env, values);
  const required: readonly StoredSettingKey[] = STORED_SETTING_GROUPS[group];
  return required.filter((k) => !merged[k]?.trim());
}
