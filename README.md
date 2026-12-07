<div align="center">

# Comms

**An open-source, self-hostable team inbox + ticketing platform for iMessage — and beyond.**

Think Beeper for enterprise, with a help desk built in. Share an iMessage number across your team,
assign conversations as tickets, use macros, and reply together — all from a clean, fast UI you host
yourself.

![License: AGPL v3](https://img.shields.io/badge/license-AGPLv3-black)
![Next.js](https://img.shields.io/badge/Next.js-15-black)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-black)
![Self-hostable](https://img.shields.io/badge/self--hostable-Mac%20mini-black)
![PRs welcome](https://img.shields.io/badge/PRs-welcome-black)

</div>

---

## What is Comms?

Comms turns a shared iMessage number into a collaborative support inbox. It connects to
[BlueBubbles](https://bluebubbles.app) (the open-source iMessage bridge you run on a Mac) and layers a
real ticketing workflow on top: assignment, statuses, priorities, internal notes, tags, and macros.

iMessage is the first channel. WhatsApp, Instagram, Messenger, Signal, Telegram, SMS and more can
join the same inbox through Beeper's open-source bridges — optional and off by default
([how](docs/channels.md)).

### Features

- 📨 **Shared inbox** — every iMessage conversation in one place, in real time (SSE-powered live updates)
- 🎫 **Ticketing** — status (open / pending / snoozed / closed), priority, assignment to people, tags
- 📝 **Internal notes** — discuss a conversation privately without messaging the customer
- ⚡ **Macros** — one-click canned responses
- 👥 **Multi-agent safe** — per-conversation send serialization + echo reconciliation so two agents
  on one number never collide
- 🔌 **BlueBubbles bridge** — auto webhook registration, Private API feature detection, history backfill
- 💬 **Other apps, optional** — WhatsApp, Instagram, Messenger, Signal, Telegram, SMS and more through
  the mautrix bridges, each switched on individually ([setup](docs/channels.md))
- 🤖 **MCP server built in** — connect Claude, ChatGPT, Cursor or any MCP client in a click and let it triage, reply,
  note, tag, assign and close conversations as a teammate ([setup](#connect-claude-or-any-agent-mcp))
- 🛫 **AI autopilot (optional, off by default)** — the AI answers routine questions from notes you write,
  with a rule per topic: draft only, send after a delay (cancel anytime), or send immediately
  (Settings → Autopilot)
- 🔐 **Flexible auth** — local email + password (zero config), magic-link email, and Google/GitHub SSO
- 🎨 **Clean, enterprise UI** — black & white, shadcn/ui + Framer Motion
- 🖥️ **Runs on your own Mac mini** — the Mac you already need for iMessage runs all of Comms:
  no hosting bill, no cloud database, photos stay on the Mac ([how](#run-it-on-your-mac-mini-recommended))
- 🚀 **Or in the cloud** — one-click Railway, Cloudflare Containers, or Supabase for the database
  and files ([options](#other-ways-to-host-it))

## Download

There are two apps, and most teams need both: one Mac runs Comms, and everyone else uses the team
app (or just a browser).

| You are…                                          | Download                                                         | What it does                                                                                             |
| ------------------------------------------------- | ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Setting up the office Mac (the one with iMessage) | **Comms for Mac**: `Comms-<version>-arm64.dmg` (Intel: `x86_64`) | Runs all of Comms on that Mac: database, iMessage via BlueBubbles, the inbox. [More](apps/mac/README.md) |
| A teammate on **Windows**                         | **Comms Desktop**: `Comms-Desktop-Setup-<version>.exe`           | The inbox in its own window, with notifications and an unread badge. [More](apps/desktop/README.md)      |
| A teammate on a **Mac**                           | **Comms Desktop**: `Comms-Desktop-<version>-mac.dmg`             | Same, for Mac                                                                                            |
| A teammate on **Linux**                           | **Comms Desktop**: `.AppImage` or `.deb`                         | Same, for Linux                                                                                          |

**New here? Follow the [step-by-step setup guide](docs/setup.md)**: the office Mac first, then
everyone else, about ten minutes in all.

All of them are on the [latest release](https://github.com/shifulaboratories/comms/releases/latest).
Comms Desktop finds the office Mac on your Wi-Fi by itself, or takes the link your admin gives you,
and updates itself.

**Why Windows doesn't run the server:** iMessage only works on a Mac, so the Mac that sends your
iMessages is the natural home for Comms. Windows and Linux computers connect to it. (If you'd rather
not keep a Mac running everything, Comms can also be [hosted in the cloud](#other-ways-to-host-it);
BlueBubbles still needs a Mac.)

## Run it on your Mac mini (recommended)

iMessage only works through a Mac, so every Comms setup already has one: the Mac signed in to
your business's iMessage, running [BlueBubbles](https://bluebubbles.app). That same Mac can run
all of Comms, which makes it the cheapest and simplest way to host it.

```
 Customers ⇄ iMessage ⇄ BlueBubbles ⇄ Comms ──── your team, in the browser or Claude
             └──────────── all on this Mac ────────────┘          ↑
                                       free Cloudflare Tunnel ────┘ (optional, for outside access)
```

1. Download **Comms for Mac** from the
   [latest release](https://github.com/shifulaboratories/comms/releases/latest), drag it to
   Applications and open it.
2. Follow the five setup screens: sign in to Messages, install BlueBubbles (one button), keep the
   Mac awake, start. No Terminal, no accounts, no variables.
3. Open Comms, create your admin account, click **Connect** on the "BlueBubbles is ready on this
   Mac" card. Teammates on your Wi-Fi use `http://<this-mac>.local:3000`.
4. Want it from anywhere, or in Claude and ChatGPT? Turn on **Remote access** in the app's
   settings for a free Cloudflare link.
5. Teammates install **Comms Desktop** (Windows, Mac or Linux), which lists this Mac by itself
   when they're on the same Wi-Fi. A browser works just as well.

The app bundles and runs everything itself: Postgres for the database, Valkey (a free Redis) for
the queue, Comms, and Cloudflare's tunnel. Photos and files are stored on the Mac's own disk.
More: [Comms for Mac](apps/mac/README.md), or the [Terminal/Homebrew route](deploy/mac-mini/README.md).

### What it costs

| What                                                                    | Needed?                           | Cost                                                                            |
| ----------------------------------------------------------------------- | --------------------------------- | ------------------------------------------------------------------------------- |
| A Mac that stays on (a Mac mini is ideal) plus an Apple ID for iMessage | ✅ Yes, for iMessage on any setup | the Mac you already have                                                        |
| Database, queue, file storage                                           | ✅ Yes                            | **$0**, they run on the Mac                                                     |
| Access from outside the office, https for Claude/ChatGPT                | ⬜ Optional                       | **$0** with a Cloudflare quick link (the address changes when the Mac restarts) |
| A permanent address like `inbox.yourbusiness.com`                       | ⬜ Optional                       | a domain, about $10 a year; the Cloudflare tunnel itself is free                |
| AI replies, summaries, autopilot                                        | ⬜ Optional                       | your Anthropic API usage                                                        |
| Magic-link sign-in and email invites                                    | ⬜ Optional                       | any SMTP provider, most have a free tier; passwords work without it             |
| WhatsApp, Signal, Instagram and more                                    | ⬜ Optional                       | free with a Beeper account ([how](docs/channels.md))                            |

Nothing here needs Railway, Supabase or an S3 bucket.

**Backups:** turn on **Time Machine** for this Mac. Everything Comms keeps lives in
`~/Library/Application Support/Comms` (database, files, settings), and Time Machine copies it from
a point-in-time snapshot, which Postgres restores from cleanly.

## Updating

One click on the Mac (menu bar → **Install update and restart**), one command on Docker
(`docker compose pull && docker compose up -d`), automatic on Railway. Skipping versions is
fine: the database is backed up, then every change in between is applied in one go and rolled
back if anything fails. Admins see when a new version is out, with its release notes. Details
for every setup: **[docs/updating.md](docs/updating.md)**.

## Other ways to host it

Prefer the cloud, or want the inbox to keep serving while the office Mac is offline? Comms runs
anywhere Docker runs. BlueBubbles still needs a Mac with iMessage; the hosted Comms reaches it
over the internet.

- **[Railway](#deploy-to-railway-step-by-step)**: one project, Postgres + Redis + Comms, two
  variables. The step-by-step guide is below.
- **[Cloudflare Containers](#deploy-to-cloudflare)**: Comms on Cloudflare, with Postgres and
  Redis from providers such as Neon and Upstash, and files in R2.
- **[Supabase](#use-supabase-for-the-database-and-files)**: use a Supabase project for the
  database and file storage, with Comms on Railway, Cloudflare or your Mac.

## Deploy to Railway (step by step)

You'll create **one Railway project with three services**: Postgres, Redis, and **Comms**
itself (the web server also runs the background worker). It takes about 5 minutes, and you
**don't type a single value yourself**.

> **The whole config in one glance — just 2 variables:**
>
> ```bash
> DATABASE_URL=${{ Postgres.DATABASE_URL }}
> REDIS_URL=${{ Redis.REDIS_URL }}
> ```
>
> Both are one-click _references_, not values you invent. Everything else is automatic:
> Comms generates and stores its own app secret on first boot, derives its public URL,
> and runs database migrations for you. Email, AI, file attachments, and OAuth are
> **optional** and added later from inside the app or as extra variables — never required
> to get started.

### Before you begin

You'll need:

- A free [Railway](https://railway.com) account (sign in with GitHub).
- A **fork** of this repo on your own GitHub account (click **Fork** at the top of this page).
- A Mac signed into iMessage running [BlueBubbles](https://bluebubbles.app) — this is what
  connects Comms to iMessage. You can set this up after deploying (see
  [How the iMessage bridge works](#how-the-imessage-bridge-works)).

Nothing to install on your own computer — the whole app runs on Railway.

### 1. Create the project from this repo

- Go to [railway.com](https://railway.com) → **New Project** → **Deploy from GitHub repo** → pick your fork of `comms`.
- Railway creates one service from the repo. We'll make this the **web** service in step 4.

### 2. Add Postgres

- In the project, click **New** → **Database** → **Add PostgreSQL**. Leave it named **`Postgres`**.

### 3. Add Redis

- Click **New** → **Database** → **Add Redis**. Leave it named **`Redis`**.

> Keep the default names `Postgres` and `Redis` — the variable references below use them. If you rename a database, update the references to match.

### 4. Configure the web service

Open the repo service from step 1, then:

**a. Point it at the web config.** Settings → **Config-as-code / Railway Config File** → set the path to:

```
apps/web/railway.json
```

This tells Railway to build the Docker image, run database migrations automatically before each deploy, start the web server, and health-check `/api/health`.

**b. Set the web service variables.** On the web service → **Variables** → **Raw Editor** → paste exactly:

```bash
DATABASE_URL=${{ Postgres.DATABASE_URL }}
REDIS_URL=${{ Redis.REDIS_URL }}
```

**c. Give it a public URL.** Settings → **Networking** → **Generate Domain**.

### 5. Deploy & finish setup

- Railway builds and deploys all three services. The web service runs migrations automatically on its first deploy.
- Open the web service's domain (e.g. `https://your-app.up.railway.app`). You'll see the **first-run setup wizard** — create your admin account.
- Go to **Settings → Inboxes → Connect BlueBubbles** and paste your BlueBubbles server URL + password (see the next section).

That's it — you're live. 🎉

### The minimal variables, explained

| Variable                | Required?   | What to set                                 | Why                                                                                                                      |
| ----------------------- | ----------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `DATABASE_URL`          | ✅ Yes      | `${{ Postgres.DATABASE_URL }}`              | Connects to Postgres. A reference — no value to type.                                                                    |
| `REDIS_URL`             | ✅ Yes      | `${{ Redis.REDIS_URL }}`                    | Queues + realtime. A reference — no value to type.                                                                       |
| _(app secret)_          | ⚙️ Auto     | —                                           | Generated and stored in the database on first boot. Nothing to set.                                                      |
| _(public URL)_          | ⚙️ Auto     | —                                           | Derived from Railway's generated domain. Nothing to set.                                                                 |
| `APP_SECRET`            | ⬜ Optional | `${{ secret(48) }}` (a **shared** variable) | Override the auto-generated secret. Recommended for production hardening — keeps the encryption key out of the database. |
| `ANTHROPIC_API_KEY`     | ⬜ Optional | your Claude API key                         | Enables AI summaries, draft replies, and auto-triage.                                                                    |
| `S3_*`                  | ⬜ Optional | from a Storage Bucket / S3                  | Enables file attachments (see below).                                                                                    |
| `SMTP_*`                | ⬜ Optional | your mail provider                          | Enables magic-link sign-in, invites, notifications.                                                                      |
| `GOOGLE_*` / `GITHUB_*` | ⬜ Optional | OAuth app creds                             | Enables Google / GitHub sign-in.                                                                                         |

See [`.env.example`](./.env.example) for the full list with descriptions.

### Optional: file attachments

Attachments need S3-compatible storage. The easiest on Railway is a native **Storage Bucket**
(**New → Storage Bucket**). Then add these to the Comms service, mapping the
bucket's variables:

```bash
S3_ENDPOINT=${{ Bucket.ENDPOINT }}
S3_BUCKET=${{ Bucket.BUCKET_NAME }}
S3_ACCESS_KEY_ID=${{ Bucket.ACCESS_KEY_ID }}
S3_SECRET_ACCESS_KEY=${{ Bucket.SECRET_ACCESS_KEY }}
S3_REGION=auto
```

(Exact variable names depend on the bucket plugin — open the bucket's **Variables** tab to confirm. Any S3-compatible store works too: Cloudflare R2, Backblaze B2, AWS S3, Supabase Storage.)

No bucket? A Railway **Volume** works too while Comms runs as one service: mount a volume on
the Comms service (say at `/data`) and set `STORAGE_DIR=/data/files`. Skip this if you run a
separate worker service, since the two can't share one volume.

### Optional: the marketing site

`apps/www` is a separate site and is not part of the services above. Nothing in the
app needs it — skip this entirely if you're just self-hosting.

To deploy it, add another service from the same repo and point it at its own config file:

| Setting          | Value                                      |
| ---------------- | ------------------------------------------ |
| Config file path | `apps/www/railway.json`                    |
| Build variable   | `NEXT_PUBLIC_SITE_URL=https://your-domain` |

It builds from `apps/www/Dockerfile`, not the root one, so a copy change ships without
rebuilding the inbox. It needs no database, no Redis, and none of the app's variables.
`NEXT_PUBLIC_SITE_URL` is inlined at build time (it's what canonical and Open Graph tags
resolve against), so changing it requires a redeploy, not just a restart.

### Troubleshooting

- **Web crashes on boot with a DB/Redis error** → the variable references didn't resolve. Confirm `Postgres` and `Redis` are the exact service names, and that the three variables are set on the service.
- **Webhook didn't register when connecting BlueBubbles** → your app needs a public URL BlueBubbles can reach. Make sure you generated a domain (step 4d); then in **Settings → Inboxes** click **Re-register webhook**.
- **Messages don't arrive / send** → check the Comms service logs for `[comms] background worker`. The worker starts with the web server; Settings → Admin → Health shows whether it is alive.

#### Scaling out: a separate worker service

One service is plenty for a team inbox. If you want the queues on their own machine, add a
second service from the same repo with config file `apps/worker/railway.json` and the same two
variables, and set `COMMS_WORKER=separate` on the web service so it stops running its own.

## Deploy to Cloudflare

Comms also runs on [Cloudflare Containers](https://developers.cloudflare.com/containers/): one
Worker in front of two containers (web and worker) built from the same `Dockerfile`. Postgres and
Redis come from an outside provider such as Neon and Upstash, and attachments can use R2. The
marketing site deploys as static assets with no containers.

Full guide: [`deploy/cloudflare/README.md`](deploy/cloudflare/README.md).

## Use Supabase for the database and files

Comms needs a plain Postgres database, and a Supabase project is one, so it can stand in for
Railway's Postgres (or the Mac's) wherever Comms runs. Redis still comes from your host (Railway
Redis, Upstash, or the Mac).

1. In Supabase, open **Connect** and copy the **Session pooler** connection string (port 5432).
   Set it as `DATABASE_URL`. Use the session pooler or the direct connection, not the transaction
   pooler on port 6543, so migrations run cleanly.
2. Optional, for photos and files: create a private bucket under **Storage**, then under
   **Storage → Settings → S3 connection** create an access key and set
   `S3_ENDPOINT` (the endpoint shown there), `S3_REGION` (the project's region), `S3_BUCKET`,
   `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY`.

Migrations create everything on first boot; the only extension used is `pg_trgm`, which Supabase
includes.

## Connect Claude or any agent (MCP)

Comms is an [MCP](https://modelcontextprotocol.io) server out of the box, at `/api/mcp` on your
own deployment. Nothing to install or configure on the server.

Open **Settings → API & MCP** and pick your app. There are no keys to copy: the app signs in to
Comms with OAuth, you click **Allow**, and it acts as you (same permissions, your name and
signature on anything it sends).

| App                   | How                                                                                                         |
| --------------------- | ----------------------------------------------------------------------------------------------------------- |
| Claude (web, desktop) | **Connect Claude** copies your URL and opens Claude's connectors page: Add custom connector, paste, Connect |
| ChatGPT               | **Connect ChatGPT** copies the URL and opens ChatGPT's connector settings: create, paste, Connect           |
| Cursor · VS Code      | One click: **Add to Cursor** / **Add to VS Code** installs it, then sign in when it asks                    |
| Claude Code           | `claude mcp add --transport http comms https://your-comms.example.com/api/mcp`                              |
| Anything else         | Give it `https://your-comms.example.com/api/mcp`; clients that support MCP auth sign in on their own        |

Claude and ChatGPT reach your instance from the internet, so it needs a public **https** URL (on a
Mac Mini, a Cloudflare Tunnel does it). Connected apps are listed on the same page, with a
Disconnect button. Scripts and clients without OAuth support can use a personal access token from
the **Advanced** section there instead (`Authorization: Bearer comms_pat_…`).

**Access levels.** When you click Allow you pick what the app may do, and you can change it later
from the same page without reconnecting:

- **Full access**: everything you can do, including replying to customers.
- **Drafts only**: reads, triages, tags, assigns, adds notes and writes drafts, but never sends
  anything a customer sees. Its replies wait in your composer (or the team's shared drafts) for a
  person to press Send. The safe way to let an AI work the inbox.
- **Read only**: looks, changes nothing. Good for reports and briefings.

Personal tokens take the same levels. The level is enforced in the server actions themselves, so the
MCP server, the REST API and anything added later all obey it.

| Tool                                                                       | What it does                                                                       |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `inbox_overview`                                                           | What needs doing: yours, unassigned, unread and waiting, snoozed, your drafts      |
| `list_conversations`                                                       | The inbox, filtered by status, assignee, inbox, priority, tag, unread, SLA breach  |
| `search_conversations`                                                     | Full-text search over messages, contacts and titles                                |
| `get_conversation`                                                         | Ticket state, contact, tags and recent messages (internal notes flagged)           |
| `send_reply`                                                               | Message the customer over iMessage (respects STOP, the undo window, scheduling)    |
| `draft_reply`                                                              | Leave a reply in the composer for a person to send, optionally shared for approval |
| `add_internal_note`                                                        | Private note for teammates, with @mention notifications                            |
| `update_conversation`                                                      | Status, priority, assignee, snooze                                                 |
| `bulk_update_conversations`                                                | The same change on up to 100 conversations                                         |
| `set_follow_up`                                                            | Bring a thread back if the customer hasn't replied by a time ("friday 10am" works) |
| `tag_conversation`                                                         | Add or remove tags by name                                                         |
| `apply_macro`                                                              | Run a macro's actions and send its text (or draft it, on a drafts-only connection) |
| `start_conversation`                                                       | Text a new number or email                                                         |
| `get_contact` · `update_contact`                                           | A person's details, facts and conversations; name them, add notes or facts         |
| `lookup_customer`                                                          | What connected apps (Shopify, Stripe, CRMs) know about the person                  |
| `list_inboxes` · `list_tags` · `list_teammates` · `list_macros` · `whoami` | Lookups                                                                            |

It also ships ready-made prompts that show up in your AI app's prompt menu: **Catch me up**,
**Triage the inbox**, **Draft replies for me** and **Summarize a conversation**.

The endpoint is stateless Streamable HTTP (plain JSON responses), so it works the same on Railway,
Cloudflare and a Mac Mini. Under the hood it is a standard OAuth 2.1 authorization server (discovery,
dynamic client registration, client ID metadata documents, PKCE, rotating refresh tokens).

## How the iMessage bridge works

```
 iPhone/Mac  ⇄  iMessage  ⇄  BlueBubbles server (your Mac)  ⇄  Comms  ⇄  your team
```

1. You run [BlueBubbles](https://docs.bluebubbles.app) on a Mac signed into iMessage and expose it
   (Cloudflare Tunnel, ngrok, or your own domain).
2. In Comms, go to **Settings → Inboxes → Connect BlueBubbles** and paste the server URL + password.
   Comms verifies the connection, detects whether the Private API is available (reactions, typing,
   edits), registers an inbound webhook, and backfills recent history.
3. Inbound messages flow in via webhook → worker → your shared inbox. Replies are queued and sent
   through a per-conversation lock so multiple agents stay in sync.

For the richest feature set (reactions, typing indicators, edit/unsend, read receipts), enable the
BlueBubbles **Private API** on the Mac. Comms automatically falls back to basic mode if it isn't
available.

### Optional: backup Macs and failover

One Mac per number is all you need. If you can't afford replies stalling when that Mac sleeps, loses
wifi or restarts, add a second one under **Settings → Inboxes → Add a backup Mac**:

- **Same number (seamless).** Sign the second Mac in to the same Apple ID and run BlueBubbles on it.
  Comms heartbeats every Mac each minute; when the primary misses three, replies go out through the
  backup and the customer sees the same number. Once the primary is back it takes over again.
- **Different numbers (a pool).** Add a Mac on another number to the same inbox. Each conversation
  stays on the number the customer texted. If that number is offline, replies wait for it, unless you
  turn on **Reply from another number when one is offline**, which sends one-to-one replies from a
  number that's up. Group chats never move.

Each Mac can be named, paused, or made primary from its card. Admins get an in-app notification when
a Mac goes offline or recovers, saying what happens to replies meanwhile. Paste a Slack or Discord
incoming-webhook URL under **Outage alerts** to get the same message in a channel.

## Architecture

A pnpm monorepo, one Docker image, two runtime roles. In production the web server starts the
worker as a child process, so one service runs everything; set `COMMS_WORKER=separate` to run
the worker as its own service instead.

```
apps/
  web/        Next.js 15 (App Router) — UI, API routes, server actions, auth
  worker/     BullMQ worker — inbound ingestion, outbound sends, attachments, backfill, heartbeats
  www/        Marketing site — deploys separately, depends on no workspace package
packages/
  db/         Drizzle ORM schema + migrations + client (Postgres)
  core/       Shared libs — config, crypto, Redis/queues, file storage, realtime, BlueBubbles client
  ai/         Claude-powered features (summarize, suggest reply, triage)
  enterprise/ Paid edition — separately licensed, never required to run Comms
```

- **Database:** Postgres via Drizzle ORM
- **Queues + realtime:** Redis (BullMQ for jobs, pub/sub for live UI updates over SSE)
- **Storage:** a folder on the machine (`STORAGE_DIR`, what the Mac app uses) or any
  S3-compatible store (Railway Storage Bucket, Cloudflare R2, Supabase Storage, MinIO, AWS S3)
- **Auth:** Auth.js (NextAuth v5) — credentials + magic-link + OAuth
- **UI:** Tailwind CSS + shadcn/ui + Framer Motion

## Local development

The fastest way — the whole stack (Postgres + Redis + MinIO + Comms) in one command:

```bash
docker compose up --build       # then open http://localhost:3000
```

Or run it with pnpm. Prerequisites: Node 22+, pnpm 10+, and a local Postgres + Redis.

```bash
pnpm install
cp .env.example .env            # set DATABASE_URL and REDIS_URL (that's all)

pnpm --filter @comms/db build   # build the db package
pnpm db:generate                # generate the SQL migration from the schema
pnpm db:migrate                 # apply migrations

pnpm dev                        # runs web (http://localhost:3000) + worker
```

Open http://localhost:3000 and complete the setup wizard to create your admin account.

### Useful scripts

| Command                   | Description                                                                                              |
| ------------------------- | -------------------------------------------------------------------------------------------------------- |
| `pnpm build`              | Build all packages and apps                                                                              |
| `pnpm dev`                | Run web + worker in watch mode                                                                           |
| `pnpm db:generate`        | Generate a Drizzle migration from schema changes                                                         |
| `pnpm db:migrate`         | Apply pending migrations                                                                                 |
| `pnpm db:studio`          | Open Drizzle Studio                                                                                      |
| `pnpm typecheck`          | Type-check the whole repo                                                                                |
| `pnpm test`               | Run the unit test suite (Vitest)                                                                         |
| `./scripts/smoke-test.sh` | Boot the full Docker stack and verify it comes up healthy                                                |
| `pnpm test:e2e`           | After `pnpm build`, with an empty database: walk setup, invite, join, send, receive and MCP in a browser |

## Roadmap

- [ ] Outbound attachments & reactions from the UI
- [ ] Command palette + keyboard shortcuts
- [ ] SLA timers & reporting
- [ ] WhatsApp and additional channels
- [ ] Saved views & advanced search
- [ ] Multi-tenant (hosted) mode

## License

Comms is **AGPLv3** — see [LICENSE](./LICENSE).

In practice, for almost everyone: run it for your team, free, forever, including
commercially, with no seat limit and no license key. Fork it, modify it, deploy it
anywhere. The one obligation the AGPL adds over the GPL only applies if you modify
Comms _and_ offer the modified version to other people over a network — then you owe
those users your changes. Running it unmodified, or keeping your changes internal to
your own company, requires nothing of you.

### The one exception

`packages/enterprise/` is **not** AGPLv3. It is source-available under the
[Comms Enterprise Edition License](./packages/enterprise/LICENSE): free to read,
modify, and run in development, but production use needs a subscription.

It contains three things, and nothing else:

| Feature     | What it is                                                                    |
| ----------- | ----------------------------------------------------------------------------- |
| `billing`   | Metered seats, plans, invoices, payment webhooks. Powers the hosted version.  |
| `sso`       | SAML 2.0 / OIDC against a corporate IdP, SCIM provisioning, domain auto-join. |
| `audit-log` | Retention windows and CSV / SIEM export over the audit trail.                 |

**Everything else stays free, permanently.** The shared inbox, ticketing, macros,
automations, RBAC, AI features and the BlueBubbles bridge are all AGPLv3. So are
email + password, magic links, and Google/GitHub sign-in — only _enterprise IdP_ SSO
is paid. So is the `audit_logs` table and every write to it — only the retention and
export surface on top is paid.

Nothing in `packages/enterprise/` is required to run Comms, and the hosted version is
this same repository with billing switched on, not a private fork.

### Contributing

Contributions are accepted under the terms in [CONTRIBUTING.md](./CONTRIBUTING.md),
which include a license grant allowing the project to distribute contributions under
both licenses. You keep the copyright in your own work. Sign off your commits with
`git commit -s`.
