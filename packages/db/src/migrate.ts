import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { upgradeDatabase, UpgradeError } from './upgrade.js';
import { COMMS_VERSION } from './version.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * Bring the database up to this build. Runs before Comms serves anything:
 * Railway's `preDeployCommand`, the `migrate` service in docker compose, the
 * Cloudflare container's entrypoint, and Comms for Mac on every start.
 *
 * Exit codes: 0 ready; 1 the upgrade failed (and was rolled back);
 * 3 the database belongs to a newer Comms (see upgrade.ts).
 *
 * Only connecting is retried, because Railway's private DNS can lag container
 * start by a few seconds. A migration that fails won't pass on a retry, and
 * the database is already back where it was.
 */
async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL is required to run migrations.');

  // migrations folder ships next to the compiled output: dist/../migrations
  const migrationsFolder = join(__dirname, '..', 'migrations');
  const backupDir = process.env.COMMS_BACKUP_DIR?.trim() || null;
  const keep = Number.parseInt(process.env.COMMS_BACKUP_KEEP ?? '', 10);

  console.log(`[migrate] Comms ${COMMS_VERSION}`);
  const maxAttempts = 8;
  for (let attempt = 1; ; attempt++) {
    try {
      const result = await upgradeDatabase({
        connectionString,
        migrationsFolder,
        backupDir,
        keepBackups: Number.isFinite(keep) && keep > 0 ? keep : 5,
        allowDowngrade: /^(1|true|yes)$/i.test(process.env.COMMS_ALLOW_DOWNGRADE ?? ''),
      });
      if (result.status === 'database-newer') {
        console.error(`[migrate] ${result.message}`);
        process.exit(3);
      }
      return;
    } catch (err) {
      if (err instanceof UpgradeError) {
        console.error(`[migrate] ${err.message}`);
        process.exit(1);
      }
      console.error(`[migrate] attempt ${attempt} failed:`, (err as Error).message);
      if (attempt >= maxAttempts) throw err;
      await new Promise((r) => setTimeout(r, Math.min(1000 * 2 ** (attempt - 1), 15_000)));
    }
  }
}

main().catch((err) => {
  console.error('[migrate] fatal:', err);
  process.exit(1);
});
