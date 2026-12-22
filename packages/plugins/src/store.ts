import {
  decryptSecret,
  encryptSecret,
  getRedis,
  loadConfig,
  logger,
  randomToken,
} from '@comms/core';
import {
  and,
  eq,
  getDb,
  gt,
  isNull,
  or,
  pluginInstallations,
  pluginStorage,
  sql,
  webhookEndpoints,
  type PluginInstallation,
} from '@comms/db';
import type {
  CommsPlugin,
  PluginCapability,
  PluginContext,
  PluginManifest,
  PluginStorage,
  SettingsValues,
} from '@comms/plugin-sdk';
import { fetchWithTimeout } from '@comms/plugin-sdk';
import { codePlugin, fetchRemoteManifest, type PluginSource } from './registry.js';
import { remotePlugin } from './remote-client.js';

import { hubspotToken } from './connect/api.js';
import { HUBSPOT_SIGN_IN } from './connect/store.js';

const log = logger.child({ module: 'plugins' });

/** Redis flag the event bus checks before queueing anything for integrations. */
export { INTEGRATIONS_ACTIVE_KEY as ACTIVE_KEY } from '@comms/core';
import { INTEGRATIONS_ACTIVE_KEY as ACTIVE_KEY } from '@comms/core';

function secret() {
  return loadConfig().appSecret;
}

// ---- Settings (split secret / plain) -------------------------------------------

export function splitSettings(
  manifest: PluginManifest,
  input: Record<string, unknown>,
  previousSecrets: Record<string, string> = {},
): { settings: Record<string, unknown>; secrets: Record<string, string>; errors: string[] } {
  const settings: Record<string, unknown> = {};
  const secrets: Record<string, string> = { ...previousSecrets };
  const errors: string[] = [];
  for (const f of manifest.settings) {
    const raw = input[f.key];
    if (f.type === 'secret') {
      // Blank means "keep what's stored": the browser never sees the old value.
      if (typeof raw === 'string' && raw.trim()) secrets[f.key] = raw.trim();
      if (f.required && !secrets[f.key]) errors.push(`${f.label} is required.`);
      continue;
    }
    let v: unknown = raw ?? f.default;
    if (f.type === 'boolean') v = v === true || v === 'true' || v === 'on';
    else if (f.type === 'number')
      v = v === '' || v === undefined || v === null ? undefined : Number(v);
    else if (typeof v === 'string') v = v.trim();
    if (
      f.type === 'select' &&
      v !== undefined &&
      v !== '' &&
      !f.options?.some((o) => o.value === v)
    ) {
      errors.push(`${f.label} has an unknown option.`);
    }
    if (f.type === 'url' && typeof v === 'string' && v) {
      try {
        new URL(v.startsWith('http') ? v : `https://${v}`);
      } catch {
        errors.push(`${f.label} is not a valid URL.`);
      }
    }
    if (f.required && (v === undefined || v === '' || (typeof v === 'number' && Number.isNaN(v)))) {
      errors.push(`${f.label} is required.`);
    }
    settings[f.key] = v;
  }
  return { settings, secrets, errors };
}

function readSecrets(row: Pick<PluginInstallation, 'secretsEncrypted'>): Record<string, string> {
  if (!row.secretsEncrypted) return {};
  try {
    return JSON.parse(decryptSecret(row.secretsEncrypted, secret())) as Record<string, string>;
  } catch (err) {
    log.error(
      { err: (err as Error).message },
      'could not decrypt plugin secrets (APP_SECRET changed?)',
    );
    return {};
  }
}

// ---- Storage handed to plugins ---------------------------------------------------

export function dbStorage(installationId: string): PluginStorage {
  const db = getDb();
  return {
    async get<T>(key: string) {
      const [row] = await db
        .select({ value: pluginStorage.value })
        .from(pluginStorage)
        .where(
          and(
            eq(pluginStorage.installationId, installationId),
            eq(pluginStorage.key, key),
            or(isNull(pluginStorage.expiresAt), gt(pluginStorage.expiresAt, sql`now()`)),
          ),
        )
        .limit(1);
      return row?.value as T | undefined;
    },
    async set(key, value, ttlSeconds) {
      const expiresAt = ttlSeconds ? new Date(Date.now() + ttlSeconds * 1000) : null;
      await db
        .insert(pluginStorage)
        .values({ installationId, key, value, expiresAt })
        .onConflictDoUpdate({
          target: [pluginStorage.installationId, pluginStorage.key],
          set: { value, expiresAt },
        });
    },
    async delete(key) {
      await db
        .delete(pluginStorage)
        .where(and(eq(pluginStorage.installationId, installationId), eq(pluginStorage.key, key)));
    },
  };
}

// ---- Loaded installations ----------------------------------------------------------

export interface LoadedPlugin {
  installation: PluginInstallation;
  plugin: CommsPlugin;
  ctx: PluginContext;
}

function appUrl(): string | null {
  try {
    return loadConfig().appUrl ?? null;
  } catch {
    return null;
  }
}

export async function loadInstallation(row: PluginInstallation): Promise<LoadedPlugin | null> {
  let plugin: CommsPlugin | null = null;
  if (row.source === 'remote') {
    const signing = row.signingSecretEncrypted
      ? decryptSecret(row.signingSecretEncrypted, secret())
      : '';
    plugin = remotePlugin(row.manifest as unknown as PluginManifest, signing, { appUrl: appUrl() });
  } else {
    plugin = (await codePlugin(row.pluginId))?.plugin ?? null;
  }
  if (!plugin) {
    log.warn(
      { pluginId: row.pluginId },
      'installed plugin has no code (removed from COMMS_PLUGINS?)',
    );
    return null;
  }
  const settings = { ...(row.settings as SettingsValues), ...readSecrets(row) } as SettingsValues;
  // Signed in to HubSpot instead of using a key: use that sign-in's live token.
  if (row.pluginId === 'hubspot' && settings.accessToken === HUBSPOT_SIGN_IN)
    settings.accessToken = await hubspotToken();
  const pluginLog = logger.child({ plugin: row.pluginId });
  return {
    installation: row,
    plugin,
    ctx: {
      settings,
      fetch: fetchWithTimeout(10_000),
      storage: dbStorage(row.id),
      appUrl: appUrl(),
      log: {
        info: (m, d) => pluginLog.info(d ?? {}, m),
        warn: (m, d) => pluginLog.warn(d ?? {}, m),
        error: (m, d) => pluginLog.error(d ?? {}, m),
      },
    },
  };
}

export async function listInstallations(): Promise<PluginInstallation[]> {
  return getDb().select().from(pluginInstallations).orderBy(pluginInstallations.createdAt);
}

/** Enabled installations with their code, optionally filtered by capability. */
export async function loadEnabled(capability?: PluginCapability): Promise<LoadedPlugin[]> {
  const rows = await getDb()
    .select()
    .from(pluginInstallations)
    .where(eq(pluginInstallations.enabled, true));
  const loaded = await Promise.all(rows.map(loadInstallation));
  return loaded.filter(
    (l): l is LoadedPlugin =>
      l !== null && (!capability || l.plugin.manifest.capabilities.includes(capability)),
  );
}

export async function getLoaded(installationId: string): Promise<LoadedPlugin | null> {
  const [row] = await getDb()
    .select()
    .from(pluginInstallations)
    .where(eq(pluginInstallations.id, installationId))
    .limit(1);
  return row ? loadInstallation(row) : null;
}

/** An installed app by its manifest id (one installation per app). */
export async function getLoadedByPluginId(pluginId: string): Promise<LoadedPlugin | null> {
  const [row] = await getDb()
    .select()
    .from(pluginInstallations)
    .where(eq(pluginInstallations.pluginId, pluginId))
    .limit(1);
  return row ? loadInstallation(row) : null;
}

export async function recordError(installationId: string, err: unknown): Promise<void> {
  const message = (err instanceof Error ? err.message : String(err)).slice(0, 500);
  await getDb()
    .update(pluginInstallations)
    .set({ lastError: message, lastErrorAt: new Date() })
    .where(eq(pluginInstallations.id, installationId))
    .catch(() => {});
}

export async function clearError(installationId: string): Promise<void> {
  await getDb()
    .update(pluginInstallations)
    .set({ lastError: null, lastErrorAt: null })
    .where(eq(pluginInstallations.id, installationId));
}

// ---- Install / configure / remove ----------------------------------------------------

export type InstallInput =
  | { pluginId: string; settings: Record<string, unknown> }
  | { manifestUrl: string; settings: Record<string, unknown> };

export async function installPlugin(
  input: InstallInput,
  userId: string | null,
): Promise<
  | { ok: true; installation: PluginInstallation; signingSecret?: string }
  | { ok: false; error: string }
> {
  let manifest: PluginManifest;
  let source: PluginSource;
  let manifestUrl: string | null = null;
  if ('manifestUrl' in input) {
    try {
      manifest = await fetchRemoteManifest(input.manifestUrl);
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
    source = 'remote';
    manifestUrl = input.manifestUrl;
  } else {
    const found = await codePlugin(input.pluginId);
    if (!found) return { ok: false, error: `No app with id "${input.pluginId}".` };
    manifest = found.plugin.manifest;
    source = found.source;
  }
  const { settings, secrets, errors } = splitSettings(manifest, input.settings);
  if (errors.length) return { ok: false, error: errors.join(' ') };

  const existing = await getDb()
    .select({ id: pluginInstallations.id })
    .from(pluginInstallations)
    .where(eq(pluginInstallations.pluginId, manifest.id))
    .limit(1);
  if (existing.length) return { ok: false, error: `${manifest.name} is already installed.` };

  const signingSecret = source === 'remote' ? `cps_${randomToken(32)}` : undefined;
  const [row] = await getDb()
    .insert(pluginInstallations)
    .values({
      pluginId: manifest.id,
      source,
      manifest: manifest as unknown as Record<string, unknown>,
      manifestUrl,
      enabled: true,
      settings,
      secretsEncrypted: Object.keys(secrets).length
        ? encryptSecret(JSON.stringify(secrets), secret())
        : null,
      signingSecretEncrypted: signingSecret ? encryptSecret(signingSecret, secret()) : null,
      installedBy: userId,
    })
    .returning();
  await refreshActiveFlag();
  return { ok: true, installation: row!, signingSecret };
}

export async function updatePluginSettings(
  installationId: string,
  input: Record<string, unknown>,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const [row] = await getDb()
    .select()
    .from(pluginInstallations)
    .where(eq(pluginInstallations.id, installationId))
    .limit(1);
  if (!row) return { ok: false, error: 'Not installed.' };
  // Built-in and package apps change with the code, so an upgrade can add
  // settings the manifest saved at install time doesn't know about.
  const current = row.source === 'remote' ? null : (await codePlugin(row.pluginId))?.plugin;
  const manifest = current?.manifest ?? (row.manifest as unknown as PluginManifest);
  const { settings, secrets, errors } = splitSettings(manifest, input, readSecrets(row));
  if (errors.length) return { ok: false, error: errors.join(' ') };
  await getDb()
    .update(pluginInstallations)
    .set({
      manifest: manifest as unknown as Record<string, unknown>,
      settings,
      secretsEncrypted: Object.keys(secrets).length
        ? encryptSecret(JSON.stringify(secrets), secret())
        : null,
      lastError: null,
      lastErrorAt: null,
    })
    .where(eq(pluginInstallations.id, installationId));
  await clearLookupCache();
  return { ok: true };
}

export async function setPluginEnabled(installationId: string, enabled: boolean): Promise<void> {
  await getDb()
    .update(pluginInstallations)
    .set({ enabled })
    .where(eq(pluginInstallations.id, installationId));
  await clearLookupCache();
  await refreshActiveFlag();
}

export async function uninstallPlugin(installationId: string): Promise<void> {
  await getDb().delete(pluginInstallations).where(eq(pluginInstallations.id, installationId));
  await clearLookupCache();
  await refreshActiveFlag();
}

/** Re-fetch a remote manifest (new settings fields, new endpoint). */
export async function refreshRemoteManifest(
  installationId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const [row] = await getDb()
    .select()
    .from(pluginInstallations)
    .where(eq(pluginInstallations.id, installationId))
    .limit(1);
  if (!row || row.source !== 'remote' || !row.manifestUrl)
    return { ok: false, error: 'Not a remote app.' };
  try {
    const manifest = await fetchRemoteManifest(row.manifestUrl);
    if (manifest.id !== row.pluginId)
      return { ok: false, error: `The manifest id changed to "${manifest.id}".` };
    await getDb()
      .update(pluginInstallations)
      .set({ manifest: manifest as unknown as Record<string, unknown> })
      .where(eq(pluginInstallations.id, installationId));
    return { ok: true };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

/** The settings form's current values: plain values, plus which secrets are set. */
export function publicSettings(row: PluginInstallation): {
  values: Record<string, unknown>;
  secretsSet: string[];
} {
  return {
    values: row.settings as Record<string, unknown>,
    secretsSet: Object.keys(readSecrets(row)),
  };
}

// ---- Active flag + caches ----------------------------------------------------------

/**
 * Keep the event bus's gate in step with reality: set while any app is
 * enabled or any webhook endpoint is live, cleared otherwise. A fresh
 * install with nothing configured never queues a single integration job.
 */
export async function refreshActiveFlag(): Promise<boolean> {
  const db = getDb();
  const [p] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(pluginInstallations)
    .where(eq(pluginInstallations.enabled, true));
  const [w] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(webhookEndpoints)
    .where(eq(webhookEndpoints.enabled, true));
  const active = (p?.n ?? 0) + (w?.n ?? 0) > 0;
  try {
    if (active) await getRedis().set(ACTIVE_KEY, '1');
    else await getRedis().del(ACTIVE_KEY);
  } catch {
    /* redis down: the next refresh fixes it */
  }
  return active;
}

export const LOOKUP_CACHE_PREFIX = 'comms:lookup:';

export async function clearLookupCache(): Promise<void> {
  try {
    const redis = getRedis();
    let cursor = '0';
    do {
      const [next, keys] = await redis.scan(
        cursor,
        'MATCH',
        `${LOOKUP_CACHE_PREFIX}*`,
        'COUNT',
        200,
      );
      cursor = next;
      if (keys.length) await redis.del(...keys);
    } while (cursor !== '0');
  } catch {
    /* cache is best-effort */
  }
}
