import {
  SECRET_SETTING_KEYS,
  STORED_SETTING_KEYS,
  decodeStoredSettings,
  encodeStoredSettings,
  loadConfig,
  mergeStoredSettings,
  setStoredSettings,
  storedSettingSource,
  type StoredSettingKey,
} from '@comms/core';
import { readStoredSettingsRow, writeStoredSettingsRow } from '@comms/db';

/**
 * Settings → Admin → Config cards for storage, sign-in, transcription and
 * embeddings. See @comms/core stored-settings for how they combine with the
 * environment (the environment always wins).
 */

/** Read the saved values from the database into this process. */
export async function refreshStoredSettings(): Promise<void> {
  const raw = await readStoredSettingsRow();
  setStoredSettings(decodeStoredSettings(raw, loadConfig().appSecret));
}

export interface SettingView {
  key: StoredSettingKey;
  /** Shown for plain values. Secrets never leave the server: `null` + hasValue. */
  value: string | null;
  hasValue: boolean;
  secret: boolean;
  source: 'environment' | 'app' | null;
}

/** What the admin page shows: values (secrets masked) and where each comes from. */
export async function describeStoredSettings(): Promise<Record<StoredSettingKey, SettingView>> {
  const saved = decodeStoredSettings(await readStoredSettingsRow(), loadConfig().appSecret);
  const out = {} as Record<StoredSettingKey, SettingView>;
  for (const key of STORED_SETTING_KEYS) {
    const source = storedSettingSource(key, process.env, saved);
    const raw = source === 'environment' ? process.env[key]?.trim() : saved[key];
    const secret = SECRET_SETTING_KEYS.has(key);
    out[key] = {
      key,
      value: secret ? null : (raw ?? null),
      hasValue: Boolean(raw),
      secret,
      source,
    };
  }
  return out;
}

export async function saveStoredSettings(
  patch: Partial<Record<StoredSettingKey, string | undefined>>,
): Promise<void> {
  const secret = loadConfig().appSecret;
  const current = decodeStoredSettings(await readStoredSettingsRow(), secret);
  const next = mergeStoredSettings(current, patch);
  await writeStoredSettingsRow(encodeStoredSettings(next, secret) as Record<string, string>);
  setStoredSettings(next);
}
