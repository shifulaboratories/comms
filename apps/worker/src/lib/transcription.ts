import {
  decryptSecret,
  envTranscriptionConfig,
  loadConfig,
  type TranscriptionConfig,
} from '@comms/core';
import { getDb, eq, appSettings, getOptionalFeatures } from '@comms/db';

/** The app_settings key the Settings → Workspace form writes. */
export const TRANSCRIPTION_SETTING_KEY = 'voice_transcription';

export interface StoredTranscription {
  baseUrl?: string;
  model?: string;
  apiKeyEncrypted?: string;
}

/**
 * Who transcribes voice memos right now, or null when nobody should.
 *
 * Null whenever the optional feature is off — the worker must not spend a
 * provider call on something the workspace never switched on. When it is on,
 * a key saved in the app wins over the environment.
 */
export async function resolveTranscriptionConfig(): Promise<TranscriptionConfig | null> {
  const db = getDb();
  const features = await getOptionalFeatures(db);
  if (!features.voiceTranscription) return null;

  const row = await db.query.appSettings.findFirst({
    where: eq(appSettings.key, TRANSCRIPTION_SETTING_KEY),
  });
  const saved = (row?.value ?? {}) as StoredTranscription;
  if (saved.apiKeyEncrypted && saved.baseUrl && saved.model) {
    try {
      return {
        apiKey: decryptSecret(saved.apiKeyEncrypted, loadConfig().appSecret),
        baseUrl: saved.baseUrl,
        model: saved.model,
      };
    } catch {
      // A key encrypted under a different app secret is unusable; fall through.
    }
  }
  return envTranscriptionConfig();
}
