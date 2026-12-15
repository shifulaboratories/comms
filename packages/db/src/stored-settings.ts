import { eq } from 'drizzle-orm';
import { getDb } from './client.js';
import { appSettings } from './schema/system.js';

/**
 * Raw storage for the settings in @comms/core's stored-settings (S3, sign-in,
 * transcription, embeddings). Values are as encoded there: secrets are
 * already encrypted. Kept here so this package needs nothing from core.
 */
export const INTEGRATION_SETTINGS_ROW = 'integration_settings';

export async function readStoredSettingsRow(): Promise<Record<string, string>> {
  const row = await getDb().query.appSettings.findFirst({
    where: eq(appSettings.key, INTEGRATION_SETTINGS_ROW),
  });
  const v = row?.value;
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, string>) : {};
}

export async function writeStoredSettingsRow(value: Record<string, string>): Promise<void> {
  await getDb()
    .insert(appSettings)
    .values({ key: INTEGRATION_SETTINGS_ROW, value })
    .onConflictDoUpdate({ target: appSettings.key, set: { value } });
}
