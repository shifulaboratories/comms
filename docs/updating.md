# Updating Comms

Every way of running Comms updates the same way underneath: the new version
starts, upgrades the database, then serves. You never run a separate
"migrate" step, and you can skip versions. Going from 0.1 straight to 0.9 is
the same as taking every release in between.

What happens on the first start of a new version:

1. **Backup.** Comms for Mac copies the database folder first (instant on
   APFS; the last three are kept in `~/Library/Application Support/Comms/backups`).
   Docker writes a `pg_dump` to `./backups`. Anywhere `COMMS_BACKUP_DIR` is
   set and `pg_dump` exists, the same happens.
2. **Every pending database change, in order, all or nothing.** They run in
   one transaction. If any step fails, the database is rolled back to exactly
   where it was, the error is logged, and the old version keeps working.
3. **Old clients keep working.** The REST API and MCP tools only ever gain
   things (CI checks this), and Comms Desktop and the server check each other's
   version. If one is too old, it says so and offers the update instead of
   breaking.

If a newer Comms already upgraded the database, an older one refuses to start
rather than run against changes it doesn't understand. To go back on purpose,
restore the backup taken before the upgrade.

Admins see **Comms vX is available** at the top of the app when a release is
out. **Settings → Admin → General** shows how to update this server and the
notes for every release since the one you run.

## Comms for Mac (the office Mac)

Click the Comms icon in the menu bar, then **Install update and restart**.
Comms checks for updates every six hours (switch off in Settings → Updates),
verifies the download, backs up the database and restarts in about a minute.
The replaced app is kept as `~/Library/Application Support/Comms/previous/Comms.app`.

## Comms Desktop (the team app)

Updates itself in the background and installs when you quit. **Check for
updates…** is in the app menu (tray menu on Windows and Linux). If the server
needs a newer app, a bar with **Update now** appears at the top.

## Docker

```bash
docker compose pull && docker compose up -d
```

That's the whole update. To update automatically, add a nightly cron job on
the host (`crontab -e`):

```cron
0 4 * * * cd /path/to/comms && docker compose pull -q && docker compose up -d
```

To stay on one release line, put `COMMS_TAG=0.2` (newest 0.2.x) or
`COMMS_TAG=0.2.1` (exactly that) in a `.env` file next to
`docker-compose.yml`. Images are published at
`ghcr.io/shifulaboratories/comms` for Intel and ARM.

## Railway

**Image-based services** (the service's source is
`ghcr.io/shifulaboratories/comms`): open each Comms service → **Settings →
Source → Configure Auto Updates**, pick **Minor and patch** and a maintenance
window. Railway then updates by itself. The web service's pre-deploy command
(`node packages/db/dist/migrate.js`) upgrades the database first; if that fails,
Railway keeps the previous deployment running.

**Repo-based services** (deployed from a GitHub repo or the template): Railway
shows **Update available** in the project when a release lands; apply it. If
you deployed your own fork, sync the fork on GitHub and Railway redeploys.

## Cloudflare

```bash
git pull && cd deploy/cloudflare && npx wrangler deploy
```

The web container upgrades the database when it boots.

## From source (`pnpm start`, Mac mini launchd)

```bash
git pull && pnpm install && pnpm build
# then restart: `pnpm start`, or for the launchd setup:
launchctl kickstart -k gui/$(id -u)/com.comms.server
```

Set `COMMS_BACKUP_DIR=/some/folder` to get a `pg_dump` before each upgrade
(needs `pg_dump` on the PATH, or `COMMS_PG_DUMP=/path/to/pg_dump`).

## If an upgrade fails

Nothing was changed: the database is still on the old version. The message
in the log (Railway deploy logs, `docker compose logs migrate`,
`~/Library/Logs/Comms/migrate.log`) says which change failed and why.
**Settings → Admin → Health** shows it too. Open an issue with that message.

To roll back completely, run the previous version again. If the database was
already upgraded, restore the backup first:

```bash
# pg_dump backups (Docker, COMMS_BACKUP_DIR)
pg_restore --clean --if-exists --no-owner -d "$DATABASE_URL" backups/comms-0.1.0-to-0.2.0-….dump
```

On the Mac: quit Comms, replace `~/Library/Application Support/Comms/postgres`
with a folder from `…/Comms/backups`, and open the previous Comms.app.

## Settings

| Variable                | Default | What it does                                                  |
| ----------------------- | ------- | ------------------------------------------------------------- |
| `COMMS_BACKUP_DIR`      | unset   | Folder for a `pg_dump` before each upgrade. Unset: no backup. |
| `COMMS_BACKUP_KEEP`     | `5`     | How many backups to keep.                                     |
| `COMMS_PG_DUMP`         | PATH    | Path to `pg_dump`.                                            |
| `COMMS_ALLOW_DOWNGRADE` | unset   | `1` runs an older Comms against a newer database. Risky.      |
| `COMMS_TAG`             | latest  | Docker image tag for `docker compose`.                        |
