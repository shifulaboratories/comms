import 'server-only';
import {
  asc,
  eq,
  inArray,
  sql,
  roleGrants,
  EXPECTED_MIGRATION_COUNT,
  COMMS_VERSION as APP_VERSION,
  compareVersions,
} from '@comms/db';
import { aiProviders, attachments, channelConnections, inboxes, users } from '@comms/db';
import {
  QUEUE_NAMES,
  attachmentsQueue,
  aiQueue,
  integrationsQueue,
  inboundQueue,
  maintenanceQueue,
  outboundQueue,
  getRedis,
  loadConfig,
} from '@comms/core';
import { db } from '@/server/db';
import { getSetting, setSetting } from '@/server/settings';
import { isUpToDate } from '@/lib/version-compare';

/**
 * Instance-level facts for the admin panel: what version this is, whether the
 * pieces are alive, what's configured. Everything here degrades to an honest
 * "couldn't check" — an admin page that throws is useless exactly when it's
 * needed.
 */

export { APP_VERSION };

const REPO = 'shifulaboratories/comms';
const VERSION_CACHE_KEY = 'version_check';
const VERSION_CACHE_MS = 6 * 60 * 60 * 1000;

/** How this server was installed, which decides how it updates. */
export type { InstallType } from '@/lib/update-steps';
import { detectInstall, type InstallType } from '@/lib/update-steps';

/** One release newer than this server, for "what's new since your version". */
export interface ReleaseNote {
  tag: string;
  name: string | null;
  url: string;
  publishedAt: string | null;
  body: string;
}

export interface VersionInfo {
  current: string;
  /** Newest published release tag, or null when none exist / check failed. */
  latest: string | null;
  latestUrl: string | null;
  upToDate: boolean | null;
  checkedAt: string | null;
  /** Human note when latest is null ("no releases yet", "couldn't reach GitHub"). */
  note: string | null;
  /** Every release newer than this one, newest first: a jump of several versions shows all of them. */
  newer: ReleaseNote[];
  install: InstallType;
}

interface VersionCache {
  latest: string | null;
  latestUrl: string | null;
  note: string | null;
  checkedAt: string;
  releases?: ReleaseNote[];
}

interface GithubRelease {
  tag_name?: string;
  name?: string | null;
  html_url?: string;
  published_at?: string | null;
  body?: string | null;
  draft?: boolean;
  prerelease?: boolean;
}

const MAX_NOTES = 12;
const MAX_BODY = 6000;

async function refreshVersionCache(cached: VersionCache | null): Promise<VersionCache> {
  const fresh: VersionCache = {
    latest: null,
    latestUrl: null,
    note: null,
    checkedAt: new Date().toISOString(),
    releases: [],
  };
  try {
    const res = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=30`, {
      headers: { Accept: 'application/vnd.github+json' },
      signal: AbortSignal.timeout(6000),
      cache: 'no-store',
    });
    if (!res.ok) {
      fresh.note = `GitHub answered HTTP ${res.status}.`;
    } else {
      const published = ((await res.json()) as GithubRelease[])
        .filter((r) => !r.draft && !r.prerelease && r.tag_name)
        .sort((a, b) => compareVersions(b.tag_name!, a.tag_name!));
      if (published.length === 0) fresh.note = 'No releases published yet.';
      fresh.latest = published[0]?.tag_name ?? null;
      fresh.latestUrl = published[0]?.html_url ?? null;
      fresh.releases = published.slice(0, MAX_NOTES).map((r) => ({
        tag: r.tag_name!,
        name: r.name ?? null,
        url: r.html_url ?? `https://github.com/${REPO}/releases/tag/${r.tag_name}`,
        publishedAt: r.published_at ?? null,
        body: (r.body ?? '').slice(0, MAX_BODY),
      }));
    }
  } catch {
    fresh.note = 'Could not reach GitHub to check.';
  }
  // A failed check must not erase a previous good answer.
  const next =
    fresh.latest === null && cached?.latest
      ? { ...cached, note: fresh.note, checkedAt: fresh.checkedAt }
      : fresh;
  await setSetting(VERSION_CACHE_KEY, next);
  return next;
}

function toVersionInfo(cached: VersionCache | null): VersionInfo {
  const latest = cached?.latest ?? null;
  return {
    current: APP_VERSION,
    latest,
    latestUrl: cached?.latestUrl ?? null,
    upToDate: latest ? isUpToDate(APP_VERSION, latest) : null,
    checkedAt: cached?.checkedAt ?? null,
    note: cached?.note ?? null,
    newer: (cached?.releases ?? []).filter((r) => compareVersions(r.tag, APP_VERSION) > 0),
    install: detectInstall(),
  };
}

export async function getVersionInfo(force = false): Promise<VersionInfo> {
  let cached = (await getSetting<VersionCache>(VERSION_CACHE_KEY)) ?? null;
  const stale =
    !cached?.checkedAt || Date.now() - new Date(cached.checkedAt).getTime() > VERSION_CACHE_MS;
  if (force || stale) cached = await refreshVersionCache(cached);
  return toVersionInfo(cached);
}

let refreshing: Promise<unknown> | null = null;

/**
 * For every page load (the admins' "update available" strip): answers from
 * the cache at once and refreshes it in the background when stale, so a slow
 * GitHub never slows the inbox.
 */
export async function getCachedVersionInfo(): Promise<VersionInfo> {
  const cached = (await getSetting<VersionCache>(VERSION_CACHE_KEY).catch(() => null)) ?? null;
  const stale =
    !cached?.checkedAt || Date.now() - new Date(cached.checkedAt).getTime() > VERSION_CACHE_MS;
  if (stale && !refreshing) {
    refreshing = refreshVersionCache(cached)
      .catch(() => {})
      .finally(() => (refreshing = null));
  }
  return toVersionInfo(cached);
}

// ---- Health -----------------------------------------------------------------

/**
 * One word for "can people use this right now".
 *
 * `outage` is reserved for the two dependencies nothing works without —
 * Postgres and Redis. A dead worker is `degraded`, not an outage: the app
 * still opens and history still reads, but nothing sends. Calling that an
 * outage would cry wolf; calling a dead database "degraded" would hide one.
 */
export type ServiceStatus = 'operational' | 'degraded' | 'outage';

export interface SystemHealth {
  status: ServiceStatus;
  db: { ok: boolean; latencyMs: number | null; sizeBytes: number | null; error: string | null };
  redis: { ok: boolean; latencyMs: number | null; error: string | null };
  worker: { ok: boolean; lastSeenAt: string | null };
  /** The web app answering this request — by definition up, but worth stating. */
  app: { ok: boolean; uptimeSeconds: number; memoryMb: number; nodeVersion: string };
  /**
   * Applied migrations vs what this build ships. Pending migrations are the
   * quiet cause of "column does not exist" after a partial deploy.
   */
  schema: {
    applied: number;
    expected: number;
    pending: number;
    upToDate: boolean;
    /** The database was upgraded by a newer Comms than this one. */
    ahead: boolean;
    /** The most recent upgrade the migrator recorded, if any. */
    lastUpgrade: {
      fromVersion: string | null;
      toVersion: string;
      at: string;
      ok: boolean | null;
      error: string | null;
      backupPath: string | null;
    } | null;
    error: string | null;
  };
  queues: { name: string; waiting: number; active: number; delayed: number; failed: number }[];
  bridges: { inboxName: string; status: string; lastHeartbeatAt: string | null }[];
  storageConfigured: boolean;
  /** 's3' (a bucket), 'disk' (this machine's STORAGE_DIR) or null. */
  storageDriver: 's3' | 'disk' | null;
  /**
   * Photos waiting for somewhere to live. Non-zero with storage off is the
   * whole reason this number exists: it turns "images don't show up" from a
   * mystery into a sentence.
   */
  attachmentsPending: number;
  smtpConfigured: boolean;
  transcriptionConfigured: boolean;
}

export async function getSystemHealth(): Promise<SystemHealth> {
  const cfg = loadConfig();

  const dbHealth: SystemHealth['db'] = { ok: false, latencyMs: null, sizeBytes: null, error: null };
  try {
    const t0 = Date.now();
    await db.execute(sql`select 1`);
    dbHealth.latencyMs = Date.now() - t0;
    dbHealth.ok = true;
    const size = await db.execute(sql`select pg_database_size(current_database()) as size`);
    const row = (size as unknown as { rows?: { size?: string | number }[] }).rows?.[0];
    dbHealth.sizeBytes = row?.size != null ? Number(row.size) : null;
  } catch (err) {
    dbHealth.error = (err as Error).message;
  }

  const redisHealth: SystemHealth['redis'] = { ok: false, latencyMs: null, error: null };
  let workerAlive: string | null = null;
  try {
    const t0 = Date.now();
    await getRedis().ping();
    redisHealth.latencyMs = Date.now() - t0;
    redisHealth.ok = true;
    workerAlive = await getRedis().get('comms:worker:alive');
  } catch (err) {
    redisHealth.error = (err as Error).message;
  }

  // The worker refreshes its beacon every 60s with a 180s expiry, so a live
  // key IS the health check; how recent is just detail.
  const workerLastSeen = workerAlive ? new Date(Number(workerAlive)) : null;

  const queueHandles = [
    { name: QUEUE_NAMES.inbound, q: inboundQueue() },
    { name: QUEUE_NAMES.outbound, q: outboundQueue() },
    { name: QUEUE_NAMES.attachments, q: attachmentsQueue() },
    { name: QUEUE_NAMES.maintenance, q: maintenanceQueue() },
    { name: QUEUE_NAMES.ai, q: aiQueue() },
    { name: QUEUE_NAMES.integrations, q: integrationsQueue() },
  ];
  const queues: SystemHealth['queues'] = [];
  for (const { name, q } of queueHandles) {
    try {
      const counts = await q.getJobCounts('waiting', 'active', 'delayed', 'failed');
      queues.push({
        name: name.replace('comms-', ''),
        waiting: counts.waiting ?? 0,
        active: counts.active ?? 0,
        delayed: counts.delayed ?? 0,
        failed: counts.failed ?? 0,
      });
    } catch {
      queues.push({
        name: name.replace('comms-', ''),
        waiting: -1,
        active: -1,
        delayed: -1,
        failed: -1,
      });
    }
  }

  const bridgeRows = await db
    .select({
      inboxName: inboxes.name,
      status: channelConnections.status,
      lastHeartbeatAt: channelConnections.lastHeartbeatAt,
    })
    .from(channelConnections)
    .innerJoin(inboxes, eq(channelConnections.inboxId, inboxes.id))
    .catch(() => []);

  const schema = await getSchemaState();

  const [pendingRow] = await db
    .select({ n: sql<number>`count(*)` })
    .from(attachments)
    .where(inArray(attachments.status, ['pending', 'failed']));
  const attachmentsPending = Number(pendingRow?.n ?? 0);

  // Rollup. Datastores are load-bearing; everything else degrades.
  const status: ServiceStatus =
    !dbHealth.ok || !redisHealth.ok
      ? 'outage'
      : !workerAlive || schema.pending > 0 || bridgeRows.some((b) => b.status === 'error')
        ? 'degraded'
        : 'operational';

  return {
    status,
    db: dbHealth,
    redis: redisHealth,
    worker: { ok: Boolean(workerAlive), lastSeenAt: workerLastSeen?.toISOString() ?? null },
    app: {
      ok: true,
      uptimeSeconds: Math.round(process.uptime()),
      memoryMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
      nodeVersion: process.version,
    },
    schema,
    queues,
    bridges: bridgeRows.map((b) => ({
      inboxName: b.inboxName,
      status: b.status,
      lastHeartbeatAt: b.lastHeartbeatAt?.toISOString() ?? null,
    })),
    storageConfigured: cfg.storageEnabled,
    storageDriver: cfg.storageDriver,
    attachmentsPending,
    smtpConfigured: cfg.smtpEnabled,
    transcriptionConfigured: cfg.transcriptionEnabled,
  };
}

/**
 * Compare migrations applied to this database against the migrations this
 * build ships. Drizzle records one row per applied migration in
 * `drizzle.__drizzle_migrations`; the journal is the build's own count.
 *
 * A mismatch means the code and the schema disagree — usually a deploy where
 * the pre-deploy migration step did not run — and it is worth saying out loud
 * rather than waiting for a query to fail.
 */
async function getSchemaState(): Promise<SystemHealth['schema']> {
  const expected = EXPECTED_MIGRATION_COUNT;
  try {
    // Count only. The table's `created_at` is NOT when the migration ran — it
    // is the migration's own timestamp copied from the journal, identical
    // across every database that applies the same build — so reporting it as
    // "last applied" would state a falsehood with a confident face.
    const res = await db.execute(sql`select count(*)::int as n from drizzle.__drizzle_migrations`);
    const row = (res as unknown as { rows?: { n?: number }[] }).rows?.[0];
    const applied = Number(row?.n ?? 0);
    return {
      applied,
      expected,
      pending: Math.max(0, expected - applied),
      upToDate: applied >= expected,
      ahead: applied > expected,
      lastUpgrade: await getLastUpgrade(),
      error: null,
    };
  } catch (err) {
    return {
      applied: 0,
      expected,
      pending: 0,
      upToDate: false,
      ahead: false,
      lastUpgrade: null,
      error: (err as Error).message,
    };
  }
}

/** Written by the migrator (packages/db/src/upgrade.ts); absent before it existed. */
async function getLastUpgrade(): Promise<SystemHealth['schema']['lastUpgrade']> {
  try {
    const res = await db.execute(sql`
      select from_version, to_version, coalesce(finished_at, started_at) as at, ok, error, backup_path
      from drizzle.comms_upgrades order by id desc limit 1`);
    const r = (res as unknown as { rows?: Record<string, unknown>[] }).rows?.[0];
    if (!r) return null;
    return {
      fromVersion: (r.from_version as string | null) ?? null,
      toVersion: String(r.to_version),
      at: new Date(r.at as string).toISOString(),
      ok: (r.ok as boolean | null) ?? null,
      error: (r.error as string | null) ?? null,
      backupPath: (r.backup_path as string | null) ?? null,
    };
  } catch {
    return null;
  }
}

// ---- People (General tab) -----------------------------------------------------

/** One row of the General tab's access matrix. */
export interface AdministratorRow {
  id: string;
  name: string | null;
  email: string;
  image: string | null;
  role: string;
  status: string;
  /** Role grants everything, including permissions added in future versions. */
  superAccess: boolean;
  adminPanel: boolean;
  impersonate: boolean;
  /** Can this account be viewed as? Super accounts deliberately cannot. */
  viewable: boolean;
  lastSeenAt: Date | null;
}

export async function getAdminOverview() {
  const [allWithRole, recent] = await Promise.all([
    db.query.users.findMany({
      columns: { id: true, name: true, email: true, image: true, status: true, lastSeenAt: true },
      with: { role: { columns: { name: true, permissions: true } } },
      orderBy: [asc(users.name)],
    }),
    db.query.users.findMany({
      columns: { id: true, name: true, email: true, lastSeenAt: true, status: true },
      with: { role: { columns: { name: true } } },
      // Hand-rolled: desc() would render "nulls last desc", which is invalid.
      orderBy: [sql`${users.lastSeenAt} desc nulls last`, asc(users.name)],
      limit: 8,
    }),
  ]);

  const toRow = (u: (typeof allWithRole)[number]): AdministratorRow => {
    const perms = u.role?.permissions ?? [];
    const superAccess = perms.includes('*');
    return {
      id: u.id,
      name: u.name,
      email: u.email,
      image: u.image,
      role: u.role?.name ?? '—',
      status: u.status,
      superAccess,
      adminPanel: roleGrants(perms, 'system.admin'),
      impersonate: roleGrants(perms, 'system.impersonate'),
      viewable: !superAccess && u.status === 'active',
      lastSeenAt: u.lastSeenAt,
    };
  };

  const rows = allWithRole.map(toRow);
  return {
    /** Anyone with any elevated access — the people worth listing here. */
    administrators: rows.filter((r) => r.superAccess || r.adminPanel || r.impersonate),
    /** Everyone, for the view-as picker. */
    allUsers: rows,
    recent: recent.map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      role: u.role?.name ?? '—',
      lastSeenAt: u.lastSeenAt,
      status: u.status,
    })),
  };
}

// ---- AI providers ---------------------------------------------------------------

/** Provider rows for the panel — keys stay encrypted and never leave the server. */
export async function listAiProvidersSafe() {
  const rows = await db.query.aiProviders.findMany({ orderBy: [asc(aiProviders.createdAt)] });
  const cfg = loadConfig();
  return {
    providers: rows.map((r) => ({
      id: r.id,
      name: r.name,
      type: r.type,
      baseUrl: r.baseUrl,
      model: r.model,
      isActive: r.isActive,
      createdAt: r.createdAt.toISOString(),
    })),
    /** The zero-config fallback: an env key that applies when no row is active. */
    envAnthropicKey: Boolean(cfg.ANTHROPIC_API_KEY),
    envModel: cfg.AI_MODEL,
  };
}
