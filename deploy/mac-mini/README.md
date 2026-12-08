# Run Comms on a Mac Mini

The cheapest way to run Comms: one Mac Mini (or any Mac that stays on) in the office, signed in
to the business's iMessage. It runs BlueBubbles, Postgres, Redis and Comms side by side, so
messages and photos never leave the building and there's no hosting bill.

```
 Customers ⇄ iMessage ⇄ BlueBubbles (this Mac) ⇄ Comms (this Mac) ⇄ your team, in the browser
```

> **The easy way:** download the **Comms for Mac** app from the
> [latest release](https://github.com/shifulaboratories/comms/releases/latest), drag it to
> Applications and open it. It runs everything below for you (database, queue, Comms, BlueBubbles
> install, start at login) with no Terminal. See [apps/mac](../../apps/mac/README.md).
>
> The rest of this guide is the manual route, for people who want Homebrew-managed services.

It takes about 20 minutes. You'll type commands into **Terminal** (Applications → Utilities).

## 1. Get the Mac ready

1. Sign in to **Messages** with the Apple ID / phone number your team will share.
2. Keep it awake: **System Settings → Energy** (or Battery → Options) → turn on **Prevent automatic
   sleeping when the display is off** and **Start up automatically after a power failure**.
3. Install [BlueBubbles Server](https://bluebubbles.app/install) and finish its setup. Note the
   **server password** you choose. Its local address is `http://localhost:1234` unless you changed
   the port.

## 2. Install the tools

Install [Homebrew](https://brew.sh) if you don't have it, then:

```bash
brew install node@22 pnpm postgresql@16 redis git
brew services start postgresql@16
brew services start redis
createdb comms
```

## 3. Install Comms

```bash
git clone https://github.com/shifulaboratories/comms.git ~/comms
cd ~/comms
pnpm install
pnpm build
```

## 4. Start it

```bash
export DATABASE_URL="postgresql://$(whoami)@localhost:5432/comms"
export REDIS_URL="redis://localhost:6379"
export STORAGE_DIR="$HOME/comms-files"   # photos and files, kept on this Mac
pnpm start
```

`pnpm start` applies database migrations, starts the web server, and starts the background worker
inside it. Open **http://localhost:3000**, create your admin account, then go to
**Settings → Inboxes → Connect BlueBubbles** and enter `http://localhost:1234` and your
BlueBubbles password.

## 5. Let your team in

Teammates on the same Wi-Fi can open `http://<mac-name>.local:3000` straight away.

To reach it from anywhere (and to connect Claude or ChatGPT, which need **https**), put it behind a
free [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/):

```bash
brew install cloudflared
cloudflared tunnel --url http://localhost:3000   # quick test: prints a https://….trycloudflare.com URL
```

For a permanent address, create a named tunnel on your own domain (see Cloudflare's guide), then
set it as Comms' public URL so links, emails and webhooks use it:

```bash
export APP_URL="https://inbox.yourbusiness.com"
```

## 6. Start automatically after a reboot

Copy the launch agent, fill in your username, and load it:

```bash
sed "s/YOUR_USER/$(whoami)/g" ~/comms/deploy/mac-mini/com.comms.server.plist \
  > ~/Library/LaunchAgents/com.comms.server.plist
launchctl load ~/Library/LaunchAgents/com.comms.server.plist
```

Comms now starts at login and restarts if it ever stops. Logs go to `~/Library/Logs/comms.log`.
The plist already sets `STORAGE_DIR` to `~/comms-files`; if you set `APP_URL`, add it to the
plist's `EnvironmentVariables` too. Turn on **automatic
login** for this user (System Settings → Users & Groups) so a power cut doesn't leave it waiting
at the login screen.

## Backups

Turn on **Time Machine** (System Settings → General → Time Machine) with an external drive or a
network disk. It copies from a point-in-time snapshot, which Postgres restores from cleanly, and
it picks up `~/comms-files` too. For an extra copy you can also run
`pg_dump -Fc comms > ~/comms-backup.dump` from a nightly cron job.

## Updating

```bash
cd ~/comms && git pull && pnpm install && pnpm build
launchctl kickstart -k gui/$(id -u)/com.comms.server
```

The database upgrades itself on start, from any older version. See
[docs/updating.md](../../docs/updating.md) for backups and rolling back.

## Troubleshooting

- **"BlueBubbles is unreachable"** → is BlueBubbles Server open and running? Try
  `curl http://localhost:1234/api/v1/ping?password=YOUR_PASSWORD`.
- **Messages arrive late or not at all** → check `~/Library/Logs/comms.log` for
  `[comms] background worker`; **Settings → Admin → Health** shows whether the worker is alive.
- **The Mac went to sleep** → re-check step 1.2; `pmset -g` should show `sleep 0`.
