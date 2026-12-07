# Comms for Mac

A menu bar app that turns a Mac (ideally a Mac mini that stays on) into the
whole Comms server. Download, drag to Applications, double-click: it runs the
database, the message queue and Comms itself, installs BlueBubbles, and hands
your team a link. Nothing to install with Homebrew, no Terminal.

```
 Customers ⇄ iMessage ⇄ BlueBubbles ⇄ Comms ──── your team, in the browser
             └──────────── all on this Mac ────────────┘
```

## What the person installing it sees

1. **Welcome**: what's about to happen.
2. **iMessage**: sign this Mac in to Messages with the shared Apple ID.
3. **BlueBubbles**: one button downloads and installs it. The app then waits
   while they grant Full Disk Access and pick a password in BlueBubbles, and
   reads that password itself. They type it only if that fails.
4. **Stay on**: open at login, keep the Mac awake, turn back on after a power
   cut (one admin password prompt), and a shortcut to automatic login.
5. **Start**: starts by itself; the first start creates the database (about a
   minute). Then **Open Comms**, create the admin account, and Comms goes
   straight to a one-click "BlueBubbles is ready on this Mac" card with
   everything filled in.
6. **Your team**: the team link, a QR code for phones, and **Copy invite**: a
   ready-to-paste message with the Comms Desktop download links (Windows, Mac,
   Linux) and the link. Also in the menu bar as **Copy invite for teammates**.

The same walkthrough, for people reading along: [docs/setup.md](../../docs/setup.md).

After that it lives in the menu bar: status of each part, Open Comms, the team
link (`http://<this-mac>.local:3000`), restart/stop, logs.

**Remote access** (Settings): a free `https://….trycloudflare.com` quick link,
or a permanent address on your own domain with a Cloudflare tunnel token. Either
also makes the Claude / ChatGPT connectors work, since they need https.

## What's inside

| Part                                | Where it comes from                                                     |
| ----------------------------------- | ----------------------------------------------------------------------- |
| The app (Swift, SwiftUI, macOS 13+) | `Sources/CommsMac`                                                      |
| Node.js 22                          | nodejs.org, checksum-verified                                           |
| PostgreSQL 17                       | the relocatable macOS builds published as `@embedded-postgres/darwin-*` |
| Valkey 8 (Redis-compatible, BSD)    | built from source                                                       |
| Comms                               | this repo: `pnpm build`, then dev dependencies pruned                   |

Data lives outside the app, so updating is just replacing the app:

- `~/Library/Application Support/Comms/`: database, queue, settings (owner-only)
- `~/Library/Application Support/Comms/files/`: photos and files from conversations
  (Comms' `STORAGE_DIR`), so no S3 bucket is needed
- `~/Library/Logs/Comms/`: one log per part

Postgres listens on `127.0.0.1:54329` and Valkey on `127.0.0.1:63799`, both
with generated passwords. Comms listens on port 3000 (or the next free one) on
all interfaces so the team can reach it.

**Backups:** turn on Time Machine. It copies `~/Library/Application Support/Comms`
from a point-in-time snapshot, which Postgres recovers from cleanly, and restoring that
folder (with the app quit) brings everything back.

### How Comms knows about BlueBubbles

The app reads BlueBubbles' own settings
(`~/Library/Application Support/bluebubbles-server/config.db`), checks the
password against BlueBubbles, and writes `{serverUrl, password}` to
`~/Library/Application Support/Comms/bluebubbles.json` (mode 0600). Comms gets
that path in `COMMS_LOCAL_BLUEBUBBLES_FILE` and offers one-click connect; the
password is read server-side and never sent to the browser. Webhooks go to
`WEBHOOK_BASE_URL=http://localhost:<port>`, so they never leave the Mac even
when a public address is set.

## Building

On a Mac with Xcode or the Command Line Tools, Node 22 and pnpm:

```bash
apps/mac/scripts/build.sh
# → apps/mac/build/Comms.app and apps/mac/build/Comms-<version>-<arch>.dmg

apps/mac/build/Comms.app/Contents/MacOS/Comms --self-test
# starts everything exactly as the app does, checks Comms answers, stops
```

`SKIP_SERVER=1` and `SKIP_RUNTIME=1` reuse the last server bundle and runtimes
while you work on the Swift side. CI (`.github/workflows/mac-app.yml`) builds
arm64 and Intel disk images, runs the self-test on each, and attaches them to
`v*` releases.

### Updates

The app checks GitHub Releases on launch and every six hours (Settings →
Updates can switch that off) and shows **Comms x.y.z is available** in the
menu. Nothing installs until someone clicks **Install and restart**. The app
then downloads the disk image for this Mac's chip, checks GitHub's SHA-256 for
it, its code signature, its bundle id and version, and (when this copy is
Developer ID signed) that the same team signed it. It quits Comms cleanly,
swaps the app, and opens the new one. Data is outside the app, so it carries
over; the replaced app stays in `Application Support/Comms/previous/` for a
manual roll back. Log: `~/Library/Logs/Comms/update.log`.

### Signing and notarization

Without a Developer ID the app is signed ad hoc. It works, but the first launch
needs right-click → **Open** (or System Settings → Privacy & Security → **Open
Anyway**). For a true double-click install, add these repository secrets and CI
signs, notarizes and staples automatically:

- `MACOS_CERTIFICATE_P12` (base64), `MACOS_CERTIFICATE_PASSWORD`
- `MACOS_CODESIGN_IDENTITY`, e.g. `Developer ID Application: Your Company (TEAMID)`
- `NOTARY_APPLE_ID`, `NOTARY_TEAM_ID`, `NOTARY_PASSWORD` (an app-specific password)

How to get each one: [docs/signing.md](../../docs/signing.md).

### Upgrading PostgreSQL

The database files are tied to the Postgres major version (17). Moving the
bundle to 18 later needs a `pg_upgrade` step in the app first.
