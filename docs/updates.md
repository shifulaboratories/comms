# Updates

How you update depends on how you run Comms. Your conversations, settings and files are kept
outside the app in every setup, so an update replaces the program and leaves your data alone.
Database changes (migrations) run by themselves when the new version starts.

## Comms for Mac (the office Mac)

The app checks GitHub Releases when it opens and every six hours, and shows
**Comms x.y.z is available** in the menu bar. Nothing installs until someone clicks
**Install and restart**.

Before installing, the app checks the download's SHA-256 against GitHub's, its code signature,
bundle id and version (and, for a Developer ID signed copy, that the same team signed it). It then
quits Comms cleanly, swaps the app and opens the new one. Your data in
`~/Library/Application Support/Comms` carries over.

- **Turn automatic checks off:** menu bar → **Settings → Updates**.
- **Roll back:** the replaced app is kept in `~/Library/Application Support/Comms/previous/`.
  Quit Comms, drag that copy back into Applications, and open it.
- **Log:** `~/Library/Logs/Comms/update.log`.

> [!TIP]
> Turn on Time Machine before you rely on Comms day to day. It copies
> `~/Library/Application Support/Comms` from a point-in-time snapshot, which Postgres restores
> from cleanly.

## Comms Desktop (teammates)

Comms Desktop updates itself from GitHub Releases on Windows, with the Linux AppImage, and with
signed Mac builds. There is nothing for teammates to do. The `.deb` package updates when you
install the new `.deb`.

## Railway

Railway redeploys when the branch it watches changes. On your fork, click **Sync fork** on GitHub
(or merge the upstream `main`), and Railway builds the new version, runs migrations before the
deploy and switches over once `/api/health` answers.

## Cloudflare

Pull the new version and deploy again:

```bash
git pull
cd deploy/cloudflare && npx wrangler deploy
```

Migrations run when the web container boots.

## Docker

```bash
git pull
docker compose up --build -d
```

The `migrate` service applies migrations before Comms starts.

## Mac mini, by hand

```bash
cd ~/comms && git pull && pnpm install && pnpm build
launchctl kickstart -k gui/$(id -u)/com.comms.server
```

`pnpm start` applies migrations before it starts the server.

## Before a big jump

Updating across several versions at once is fine: migrations are applied in order. Still, take a
backup first:

- **Office Mac:** make sure Time Machine has run recently.
- **Postgres anywhere else:** `pg_dump -Fc "$DATABASE_URL" > comms-backup.dump`, or your host's
  snapshot feature (Railway, Supabase and Neon all have one).

If an update goes wrong, see [Troubleshooting](troubleshooting.md), and
[open an issue](https://github.com/shifulaboratories/comms/issues) with the logs.
