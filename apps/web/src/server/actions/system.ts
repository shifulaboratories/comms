'use server';

import { revalidatePath } from 'next/cache';
import { eq } from '@comms/db';
import {
  aiProviders,
  channelConnections,
  getStoredPublicUrl,
  isLocalUrl,
  normalizePublicUrl,
  setStoredPublicUrl,
  setRuntimeOverrides,
  clampRuntimeOverrides,
  type RuntimeOverrides,
} from '@comms/db';
import {
  STORED_SETTING_GROUPS,
  decodeStoredSettings,
  deleteObject,
  encryptSecret,
  decryptSecret,
  enqueueMaintenance,
  getObjectBytes,
  loadConfig,
  mergeStoredSettings,
  missingForGroup,
  putObject,
  validateStoredSettings,
  type StoredSettingGroup,
  type StoredSettingKey,
} from '@comms/core';
import {
  aiText,
  fetchAvailableModels,
  resetProviderCache,
  resolveBaseUrl,
  type ProviderType,
  type ResolvedProvider,
} from '@comms/ai';
import { db } from '@/server/db';
import { requirePermission } from '@/lib/session';
import { getVersionInfo } from '@/server/system';
import { saveStoredSettings } from '@/server/stored-settings';
import { readStoredSettingsRow } from '@comms/db';
import { saveSmtpSettings, clearSmtpSettings, sendMail } from '@/server/smtp';
import { activateLicense, deactivateLicense } from '@/server/license';

export type SystemResult = { ok: true } | { ok: false; error: string };

const PROVIDER_TYPES: ProviderType[] = ['anthropic', 'openai', 'google', 'xai', 'custom'];

/** Connect a provider. The key is encrypted with the app secret at rest. */
export async function addAiProvider(input: {
  name: string;
  type: string;
  apiKey: string;
  baseUrl?: string;
  model: string;
  makeActive?: boolean;
}): Promise<SystemResult> {
  await requirePermission('system.admin');

  const type = input.type as ProviderType;
  if (!PROVIDER_TYPES.includes(type)) return { ok: false, error: 'Unknown provider type.' };
  const name = input.name.trim();
  const apiKey = input.apiKey.trim();
  const model = input.model.trim();
  const baseUrl = input.baseUrl?.trim() || null;
  if (!name) return { ok: false, error: 'Give the provider a name.' };
  if (!apiKey) return { ok: false, error: 'An API key is required.' };
  if (!model) return { ok: false, error: 'A model id is required.' };
  if (type === 'custom' && !baseUrl) {
    return { ok: false, error: 'A custom provider needs its OpenAI-compatible base URL.' };
  }
  if (baseUrl && !/^https?:\/\//i.test(baseUrl)) {
    return { ok: false, error: 'Base URL must start with http(s)://.' };
  }

  // The first provider connected becomes active — connecting one and having
  // nothing change would read as broken.
  const existing = await db.query.aiProviders.findFirst({
    where: eq(aiProviders.isActive, true),
  });
  const makeActive = input.makeActive ?? !existing;

  if (makeActive) {
    await db.update(aiProviders).set({ isActive: false }).where(eq(aiProviders.isActive, true));
  }
  await db.insert(aiProviders).values({
    name,
    type,
    apiKeyEncrypted: encryptSecret(apiKey, loadConfig().appSecret),
    baseUrl,
    model,
    isActive: makeActive,
  });

  resetProviderCache();
  revalidatePath('/settings/admin');
  return { ok: true };
}

/** Make one provider the active one (or none, passing null). */
export async function setActiveAiProvider(id: string | null): Promise<SystemResult> {
  await requirePermission('system.admin');
  await db.update(aiProviders).set({ isActive: false }).where(eq(aiProviders.isActive, true));
  if (id) {
    const row = await db.query.aiProviders.findFirst({ where: eq(aiProviders.id, id) });
    if (!row) return { ok: false, error: 'Provider not found.' };
    await db.update(aiProviders).set({ isActive: true }).where(eq(aiProviders.id, id));
  }
  resetProviderCache();
  revalidatePath('/settings/admin');
  return { ok: true };
}

export async function deleteAiProvider(id: string): Promise<SystemResult> {
  await requirePermission('system.admin');
  await db.delete(aiProviders).where(eq(aiProviders.id, id));
  resetProviderCache();
  revalidatePath('/settings/admin');
  return { ok: true };
}

export type ModelListResult = { ok: true; models: string[] } | { ok: false; error: string };

/**
 * Ask the provider what this key can reach, before anything is saved.
 *
 * Takes the key straight from the form rather than a stored row: the whole
 * point is to choose a model while adding the provider, and requiring a save
 * first would mean saving a configuration with a model id you were only
 * guessing at. The key is never echoed back — only the resulting list is.
 */
export async function listProviderModels(input: {
  type: ProviderType;
  apiKey: string;
  baseUrl?: string | null;
}): Promise<ModelListResult> {
  await requirePermission('system.admin');
  if (!input.apiKey.trim()) return { ok: false, error: 'Enter an API key first.' };

  try {
    const models = await fetchAvailableModels({
      type: input.type,
      apiKey: input.apiKey.trim(),
      baseUrl: input.baseUrl?.trim() || null,
    });
    if (models.length === 0) {
      return { ok: false, error: 'The provider returned no chat models for this key.' };
    }
    return { ok: true, models };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

export type TestResult =
  | { ok: true; latencyMs: number; reply: string }
  | { ok: false; error: string };

/**
 * Round-trip a tiny prompt through a saved provider. The one thing every
 * admin does right after pasting a key, built in so they don't have to send
 * a real customer-facing draft to find out the key is wrong.
 */
export async function testAiProvider(id: string): Promise<TestResult> {
  await requirePermission('system.admin');
  const row = await db.query.aiProviders.findFirst({ where: eq(aiProviders.id, id) });
  if (!row) return { ok: false, error: 'Provider not found.' };

  const provider: ResolvedProvider = {
    type: row.type,
    apiKey: decryptSecret(row.apiKeyEncrypted, loadConfig().appSecret),
    baseUrl: resolveBaseUrl(row.type, row.baseUrl),
    model: row.model,
    source: 'panel',
  };

  const t0 = Date.now();
  try {
    const reply = await aiText({
      provider,
      // Not 20. Current Gemini and GPT models spend budget thinking before
      // they emit anything, so a tight cap comes back with an empty reply on
      // a connection that is working perfectly — the test would call a good
      // provider broken. Headroom costs a fraction of a cent, once.
      maxTokens: 256,
      system: 'Reply with exactly: ok',
      user: 'Connection test.',
    });
    return { ok: true, latencyMs: Date.now() - t0, reply: reply.slice(0, 40) || '(empty reply)' };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

/** Save the runtime-tunable config knobs (Config tab). */
export async function saveRuntimeOverrides(input: RuntimeOverrides): Promise<SystemResult> {
  await requirePermission('system.admin');
  await setRuntimeOverrides(clampRuntimeOverrides(input));
  revalidatePath('/settings/admin');
  return { ok: true };
}

// ---- Public address (Config tab) -------------------------------------------

/**
 * Save the address people and BlueBubbles reach Comms at, so nobody has to set
 * APP_URL and redeploy. Pass an empty string to go back to automatic. Changing
 * it re-registers every BlueBubbles webhook, since those carry the address.
 */
export async function savePublicUrl(input: { url: string }): Promise<SystemResult> {
  await requirePermission('system.admin');
  const cfg = loadConfig();
  if (cfg.appUrlExplicit) {
    return {
      ok: false,
      error: cfg.APP_URL
        ? 'APP_URL is set in the environment, which always wins. Remove it there to edit the address here.'
        : 'Railway sets this address for you. Add a custom domain in Railway to change it.',
    };
  }

  const raw = input.url.trim();
  const url = raw === '' ? null : normalizePublicUrl(raw);
  if (raw !== '' && !url) {
    return { ok: false, error: 'Enter a web address, like https://inbox.yourbusiness.com.' };
  }
  if (url && isLocalUrl(url)) {
    return {
      ok: false,
      error:
        'That address only works on this computer, so teammates and BlueBubbles on another Mac could not reach it. Use the address you type in your browser to open Comms.',
    };
  }

  const before = (await getStoredPublicUrl())?.url ?? null;
  await setStoredPublicUrl(url, 'admin');

  // Webhook URLs embed the address. WEBHOOK_BASE_URL (the Mac app's localhost
  // shortcut) doesn't depend on it, so there's nothing to redo then.
  if (url !== before && !cfg.WEBHOOK_BASE_URL) {
    const conns = await db.query.channelConnections.findMany({
      where: eq(channelConnections.provider, 'bluebubbles'),
      columns: { id: true },
    });
    for (const c of conns) {
      await enqueueMaintenance({ type: 'reregister', connectionId: c.id }).catch(() => {});
    }
  }

  revalidatePath('/settings/admin');
  return { ok: true };
}

// ---- Storage, sign-in, transcription, embeddings (Config tab) ---------------

const GROUP_NAMES: Record<StoredSettingGroup, string> = {
  storage: 'File storage',
  google: 'Google sign-in',
  github: 'GitHub sign-in',
  transcription: 'Transcription',
  embeddings: 'AI memory',
};

const NICE: Partial<Record<StoredSettingKey, string>> = {
  S3_ENDPOINT: 'endpoint',
  S3_BUCKET: 'bucket',
  S3_ACCESS_KEY_ID: 'access key ID',
  S3_SECRET_ACCESS_KEY: 'secret access key',
  GOOGLE_CLIENT_ID: 'client ID',
  GOOGLE_CLIENT_SECRET: 'client secret',
  GITHUB_ID: 'client ID',
  GITHUB_SECRET: 'client secret',
  TRANSCRIPTION_API_KEY: 'API key',
  EMBEDDINGS_API_KEY: 'API key',
};

export type IntegrationResult =
  | { ok: true; warning?: string }
  | { ok: false; error: string; fields?: Partial<Record<StoredSettingKey, string>> };

/**
 * Save one card's settings. Only that card's keys are touched; a secret left
 * blank keeps the saved one. Applies to this server at once and to the worker
 * within about 15 seconds; no redeploy.
 */
export async function saveIntegrationSettings(input: {
  group: StoredSettingGroup;
  values: Partial<Record<StoredSettingKey, string | undefined>>;
}): Promise<IntegrationResult> {
  await requirePermission('system.admin');
  const group = input.group;
  if (!(group in STORED_SETTING_GROUPS)) return { ok: false, error: 'Unknown settings section.' };

  // Accept only this card's keys (plus their optional extras).
  const allowed = new Set<string>(
    Object.keys(input.values).filter((k) => k.startsWith(prefixFor(group))),
  );
  const patch = Object.fromEntries(
    Object.entries(input.values).filter(([k]) => allowed.has(k)),
  ) as Partial<Record<StoredSettingKey, string | undefined>>;

  const fields = validateStoredSettings(patch);
  if (Object.keys(fields).length) {
    return { ok: false, error: Object.values(fields)[0]!, fields };
  }

  const secret = loadConfig().appSecret;
  const current = decodeStoredSettings(await readStoredSettingsRow(), secret);
  const missing = missingForGroup(group, mergeStoredSettings(current, patch));
  await saveStoredSettings(patch);
  revalidatePath('/settings/admin');
  revalidatePath('/login');

  const touchedAny = Object.values(patch).some((v) => v && v.trim());
  if (touchedAny && missing.length) {
    return {
      ok: true,
      warning: `${GROUP_NAMES[group]} stays off until you add the ${missing
        .map((k) => NICE[k] ?? k)
        .join(' and ')}.`,
    };
  }
  return { ok: true };
}

function prefixFor(group: StoredSettingGroup): string {
  return {
    storage: 'S3_',
    google: 'GOOGLE_',
    github: 'GITHUB_',
    transcription: 'TRANSCRIPTION_',
    embeddings: 'EMBEDDINGS_',
  }[group];
}

/** Write, read back and delete a tiny file, so a wrong key shows up now, not on the first photo. */
export async function testFileStorage(): Promise<SystemResult> {
  await requirePermission('system.admin');
  const cfg = loadConfig();
  if (!cfg.storageDriver) {
    return { ok: false, error: 'File storage is off. Save a bucket first.' };
  }
  const key = `healthcheck/${Date.now()}.txt`;
  try {
    await putObject(key, Buffer.from('comms storage check'), 'text/plain');
    const back = await getObjectBytes(key);
    await deleteObject(key).catch(() => {});
    if (Buffer.from(back).toString() !== 'comms storage check') {
      return { ok: false, error: 'The file came back different. Check the endpoint and bucket.' };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: explainStorageError(err as Error) };
  }
}

function explainStorageError(err: Error & { name?: string; Code?: string }): string {
  const code = err.Code ?? err.name ?? '';
  const msg = err.message ?? '';
  if (/InvalidAccessKeyId|SignatureDoesNotMatch|AccessDenied|Forbidden|403/i.test(code + msg)) {
    return 'The bucket refused the keys. Check the access key ID and secret, and that the key can read and write this bucket.';
  }
  if (/NoSuchBucket|404/i.test(code + msg)) {
    return "There's no bucket by that name at this endpoint.";
  }
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|getaddrinfo|fetch failed/i.test(msg)) {
    return "Couldn't reach the endpoint. Check the address (for R2 it looks like https://<account>.r2.cloudflarestorage.com).";
  }
  return `Storage check failed: ${msg.slice(0, 200)}`;
}

/** Force a fresh "is there a newer version" check. */
export async function recheckVersion(): Promise<SystemResult> {
  await requirePermission('system.admin');
  await getVersionInfo(true);
  revalidatePath('/settings/admin');
  return { ok: true };
}

// ---- Email (Config tab) ---------------------------------------------------

/**
 * Save SMTP settings to the database, where they override the environment and
 * apply to the next message without a redeploy.
 */
export async function saveEmailSettings(input: {
  host: string;
  port: number;
  user?: string;
  /** Omit to keep the stored password; '' clears it. */
  password?: string;
  from: string;
  secure?: boolean;
}): Promise<SystemResult> {
  await requirePermission('system.admin');
  const host = input.host.trim();
  const from = input.from.trim();
  if (!host) return { ok: false, error: 'SMTP host is required.' };
  if (!from.includes('@')) return { ok: false, error: 'From address must be an email address.' };
  const port = Number(input.port);
  if (!Number.isFinite(port) || port < 1 || port > 65535) {
    return { ok: false, error: 'Port must be between 1 and 65535.' };
  }

  await saveSmtpSettings({ ...input, host, from, port });
  revalidatePath('/settings/admin');
  return { ok: true };
}

/** Drop the database override and fall back to the environment variables. */
export async function clearEmailSettings(): Promise<SystemResult> {
  await requirePermission('system.admin');
  await clearSmtpSettings();
  revalidatePath('/settings/admin');
  return { ok: true };
}

/**
 * Prove the settings work by actually sending a message. A "test" that only
 * opened a TCP connection would pass for a mailbox that silently rejects every
 * send, which is the failure people actually hit.
 */
export async function sendTestEmail(to: string): Promise<SystemResult> {
  await requirePermission('system.admin');
  const address = to.trim();
  if (!address.includes('@')) return { ok: false, error: 'Enter a valid email address.' };

  const res = await sendMail({
    to: address,
    subject: 'Comms test email',
    text:
      'This is a test message from your Comms instance.\n\n' +
      'If you received it, email settings are working and invites will send.',
  });
  return res.ok ? { ok: true } : { ok: false, error: res.error };
}

// ---- Enterprise licence (Enterprise tab) ----------------------------------

export async function saveLicenseKey(input: {
  key: string;
  label?: string;
}): Promise<SystemResult> {
  await requirePermission('system.admin');
  const key = input.key.trim();
  if (key.length < 8) return { ok: false, error: 'That does not look like a licence key.' };
  await activateLicense(key, input.label);
  revalidatePath('/settings/admin');
  revalidatePath('/', 'layout');
  return { ok: true };
}

export async function removeLicenseKey(): Promise<SystemResult> {
  await requirePermission('system.admin');
  await deactivateLicense();
  revalidatePath('/settings/admin');
  revalidatePath('/', 'layout');
  return { ok: true };
}
