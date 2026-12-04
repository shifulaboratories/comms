'use server';

import { revalidatePath } from 'next/cache';
import {
  OPTIONAL_FEATURES,
  FEATURES_SETTING_KEY,
  getOptionalFeatures,
  attachments,
  eq,
  type OptionalFeatureKey,
  type OptionalFeatures,
} from '@comms/db';
import {
  TRANSCRIPTION_PRESETS,
  encryptSecret,
  decryptSecret,
  enqueueMaintenance,
  loadConfig,
  testTranscriptionConfig,
} from '@comms/core';
import { db } from '@/server/db';
import { getSetting, setSetting, LOCAL_CACHE_SETTING_KEY } from '@/server/settings';
import { requirePermission, requireUser, requireWriter } from '@/lib/session';

type Result = { ok: true } | { ok: false; error: string };

/** Mirrors the worker's key (apps/worker/src/lib/transcription.ts). */
const TRANSCRIPTION_SETTING_KEY = 'voice_transcription';

interface StoredTranscription {
  baseUrl?: string;
  model?: string;
  apiKeyEncrypted?: string;
}

export async function getFeatures(): Promise<OptionalFeatures> {
  await requireUser();
  return getOptionalFeatures(db);
}

/** Switch one optional feature on or off. */
export async function setFeature(key: OptionalFeatureKey, enabled: boolean): Promise<Result> {
  await requirePermission('workspace.manage');
  if (!OPTIONAL_FEATURES.some((f) => f.key === key))
    return { ok: false, error: 'Unknown feature.' };
  const current = (await getSetting<Partial<OptionalFeatures>>(FEATURES_SETTING_KEY)) ?? {};
  await setSetting(FEATURES_SETTING_KEY, { ...current, [key]: enabled });
  // The sidebar and every page read these through the app layout.
  revalidatePath('/', 'layout');
  return { ok: true };
}

/** Turn the browsers' local copy of conversations on or off for everyone. */
export async function setLocalCache(enabled: boolean): Promise<Result> {
  await requirePermission('workspace.manage');
  await setSetting(LOCAL_CACHE_SETTING_KEY, { enabled });
  revalidatePath('/', 'layout');
  return { ok: true };
}

export interface TranscriptionSettingsView {
  /** Where the key comes from right now. */
  source: 'app' | 'environment' | 'none';
  baseUrl: string;
  model: string;
  /** Last four characters, so an admin can tell which key is saved. */
  keyHint: string | null;
  presets: Record<string, { label: string; baseUrl: string; model: string }>;
}

export async function getTranscriptionSettings(): Promise<TranscriptionSettingsView> {
  await requirePermission('workspace.manage');
  const saved = (await getSetting<StoredTranscription>(TRANSCRIPTION_SETTING_KEY)) ?? {};
  const cfg = loadConfig();
  let keyHint: string | null = null;
  if (saved.apiKeyEncrypted) {
    try {
      keyHint = decryptSecret(saved.apiKeyEncrypted, cfg.appSecret).slice(-4);
    } catch {
      keyHint = null;
    }
  }
  const source = keyHint ? 'app' : cfg.TRANSCRIPTION_API_KEY ? 'environment' : 'none';
  return {
    source,
    baseUrl:
      saved.baseUrl ??
      (source === 'environment' ? cfg.TRANSCRIPTION_BASE_URL : TRANSCRIPTION_PRESETS.groq.baseUrl),
    model:
      saved.model ??
      (source === 'environment' ? cfg.TRANSCRIPTION_MODEL : TRANSCRIPTION_PRESETS.groq.model),
    keyHint,
    presets: TRANSCRIPTION_PRESETS,
  };
}

/**
 * Save the speech-to-text provider. A blank key keeps the saved one, so
 * changing the model never means pasting the key again. The key is checked
 * against the provider before it is stored.
 */
export async function saveTranscriptionSettings(input: {
  baseUrl: string;
  model: string;
  apiKey?: string;
}): Promise<Result> {
  await requirePermission('workspace.manage');
  const baseUrl = input.baseUrl.trim().replace(/\/+$/, '');
  const model = input.model.trim();
  if (!/^https?:\/\//.test(baseUrl)) return { ok: false, error: 'Enter the provider’s base URL.' };
  if (!model) return { ok: false, error: 'Enter a model.' };

  const cfg = loadConfig();
  const saved = (await getSetting<StoredTranscription>(TRANSCRIPTION_SETTING_KEY)) ?? {};
  let apiKey = input.apiKey?.trim() ?? '';
  if (!apiKey && saved.apiKeyEncrypted) {
    try {
      apiKey = decryptSecret(saved.apiKeyEncrypted, cfg.appSecret);
    } catch {
      apiKey = '';
    }
  }
  if (!apiKey) return { ok: false, error: 'Paste an API key.' };

  const test = await testTranscriptionConfig({ apiKey, baseUrl, model });
  if (!test.ok) return test;

  await setSetting(TRANSCRIPTION_SETTING_KEY, {
    baseUrl,
    model,
    apiKeyEncrypted: encryptSecret(apiKey, cfg.appSecret),
  });
  revalidatePath('/settings/workspace');
  return { ok: true };
}

/** Transcribe recent voice memos that have no text yet. */
export async function backfillTranscripts(): Promise<Result> {
  await requirePermission('workspace.manage');
  if (!(await getOptionalFeatures(db)).voiceTranscription) {
    return { ok: false, error: 'Turn on voice memo transcripts first.' };
  }
  await enqueueMaintenance(
    { type: 'transcribeBackfill' },
    { jobId: 'transcribe-backfill', removeOnComplete: true, removeOnFail: true },
  );
  return { ok: true };
}

/** The "Transcribe" button on a voice memo. */
export async function transcribeVoiceMemo(attachmentId: string): Promise<Result> {
  await requireWriter();
  if (!(await getOptionalFeatures(db)).voiceTranscription) {
    return { ok: false, error: 'Voice memo transcripts are off (Settings → Workspace).' };
  }
  const att = await db.query.attachments.findFirst({
    where: eq(attachments.id, attachmentId),
    columns: { id: true, isVoiceMemo: true, transcript: true, playableStorageKey: true },
  });
  if (!att?.isVoiceMemo) return { ok: false, error: 'That is not a voice memo.' };
  if (att.transcript) return { ok: true };
  if (!att.playableStorageKey) {
    return { ok: false, error: 'This memo has not been stored yet, so it cannot be transcribed.' };
  }
  await enqueueMaintenance(
    { type: 'transcribe', attachmentId },
    { jobId: `transcribe-${attachmentId}`, removeOnComplete: true, removeOnFail: true },
  );
  return { ok: true };
}
