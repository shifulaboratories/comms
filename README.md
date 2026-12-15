<div align="center">

<img src="docs/assets/readme/app-icon.png" alt="" width="88" height="88" />

# Comms

**The shared team inbox for your business iMessage number.**
Open source, runs on the Mac you already have.

Assign conversations as tickets, reply together without stepping on each other,
answer in one keystroke with macros, and let Claude or ChatGPT work the inbox as a teammate.

[![License: AGPL v3](https://img.shields.io/badge/license-AGPLv3-black)](./LICENSE)
![Self-hostable](https://img.shields.io/badge/self--hostable-Mac%20mini-black)
![MCP built in](https://img.shields.io/badge/MCP-built%20in-black)
![PRs welcome](https://img.shields.io/badge/PRs-welcome-black)

[**Download**](https://github.com/shifulaboratories/comms/releases/latest) ·
[**Setup guide**](docs/setup.md) ·
[**Docs**](docs/index.md) ·
[Features](#what-you-get) ·
[Install](#get-started) ·
[AI and MCP](#connect-claude-or-any-agent-mcp) ·
[Develop](#for-developers)

<br />

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/inbox-dark.png" />
  <img src="docs/assets/readme/inbox-light.png" alt="The Comms inbox: a list of customer conversations with tags, an open iMessage thread with an internal note, and the ticket panel showing assignee, status and priority" width="900" />
</picture>

</div>

## Why Comms

- **One number, the whole team.** Customers text your business like they text a friend. Everyone on
  your team answers from the same inbox, and nobody replies twice.
- **A help desk, not a group chat.** Every conversation is a ticket with an owner, a status, a
  priority and tags. Private notes stay inside the team.
- **Runs on your own Mac.** iMessage needs a Mac anyway. That Mac runs all of Comms too: no hosting
  bill, no cloud database, your messages never leave the office.
- **AI that works like a teammate.** Connect Claude, ChatGPT or Cursor in one click. It triages,
  tags, drafts and replies, with the access level you choose.

## What you get

### Reply together, live

<table>
<tr>
<td width="50%">

<img src="docs/assets/readme/reply.gif" alt="A customer texts in, the message appears live, and an agent answers with the /hours macro in two keystrokes" width="100%" />

</td>
<td width="50%" valign="top">

New messages land in real time. Type `/` for a macro, press Enter, and the reply goes out over
iMessage after a short undo window.

- 📨 **Shared inbox** for every iMessage conversation, updated live
- 🎫 **Tickets**: open, pending, snoozed, closed; priority; an owner per conversation
- 📝 **Internal notes** with @mentions, invisible to the customer
- 👥 **Safe for many agents** on one number: sends are queued per conversation, so two people never collide
- ⏰ **Snooze, follow-ups and scheduled sends**

</td>
</tr>
</table>

### Fast at the keyboard

<table>
<tr>
<td width="50%" valign="top">

**Macros.** Saved answers with placeholders like `{{contact.first_name}}`. Type `/` in the composer.

<img src="docs/assets/readme/macros.png" alt="The macro menu open above the composer, listing Order ready, Replacement on the way, Store hours and Warranty" width="100%" />

</td>
<td width="50%" valign="top">

**Command menu.** Press <kbd>⌘</kbd> <kbd>K</kbd> to assign, close, snooze, tag or jump to any conversation.

<img src="docs/assets/readme/command-menu.png" alt="The command menu filtered to 'assign', listing Assign to me, Assign to Ava Morales and Assign to Tom Becker" width="100%" />

</td>
</tr>
</table>

### Your AI, as a teammate

<table>
<tr>
<td width="58%" valign="top">

<img src="docs/assets/readme/mcp-settings.png" alt="Settings, AI assistants and MCP: one-click buttons for Claude, ChatGPT, Cursor and VS Code, plus a Claude Code command" width="100%" />

</td>
<td width="42%" valign="top">

<img src="docs/assets/readme/mcp-consent.png" alt="The consent screen: Claude wants to use Comms on your behalf, with Cancel and Allow" width="100%" />

Comms is an [MCP](https://modelcontextprotocol.io) server out of the box. Pick your app, click
**Allow**, done. No API keys to copy. Choose **Full access**, **Drafts only** (a person presses
Send) or **Read only**. [More below](#connect-claude-or-any-agent-mcp).

</td>
</tr>
</table>

### Set up in minutes, not days

<table>
<tr>
<td width="58%" valign="top">

<img src="docs/assets/readme/one-click-connect.png" alt="Connect your iMessage: BlueBubbles is ready on this Mac, with a Connect iMessage button" width="100%" />

On the office Mac, Comms finds BlueBubbles by itself. Click **Connect iMessage** and your history
imports.

</td>
<td width="42%" valign="top">

<img src="docs/assets/readme/desktop-connect.png" alt="Comms Desktop on Windows: Connect to your team's Comms, with the office Mac found on this network" width="100%" />

Teammates on Windows, Mac or Linux open **Comms Desktop**, and it finds the office Mac on the Wi-Fi.

</td>
</tr>
</table>

### And more

|                                      |                                                                                                                                                                 |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 🛫 **AI autopilot** (off by default) | Answers routine questions from notes you write, per topic: draft only, send after a delay, or send right away                                                   |
| 💬 **Other apps, optional**          | WhatsApp, Instagram, Messenger, Signal, Telegram and SMS in the same inbox through the mautrix bridges, each switched on individually ([how](docs/channels.md)) |
| 🔌 **Full BlueBubbles support**      | Webhooks register themselves, Private API features are detected (reactions, typing, edits), history backfills                                                   |
| 🛟 **Backup Macs**                   | A second Mac takes over if the first one sleeps or goes offline ([details](#how-the-imessage-bridge-works))                                                     |
| 🧩 **Apps and API**                  | Shopify, Stripe and CRM lookups, a REST API and webhooks ([plugins](docs/plugins.md))                                                                           |
| 🔐 **Sign-in your way**              | Email and password (zero config), magic links, Google or GitHub                                                                                                 |
| 🌗 **Light and dark**                | A clean black-and-white UI built on shadcn/ui                                                                                                                   |

## Get started

There are two apps, and most teams need both: **one Mac runs Comms**, and everyone else uses the
team app or a browser. Everything is on the
[latest release](https://github.com/shifulaboratories/comms/releases/latest).

| You are…                                             | Download                                                               | What it does                                                                                             |
| ---------------------------------------------------- | ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| 🖥️ Setting up the office Mac (the one with iMessage) | **Comms for Mac**<br />`Comms-for-Mac-Apple-Silicon.dmg` (or `-Intel`) | Runs all of Comms on that Mac: database, iMessage via BlueBubbles, the inbox. [More](apps/mac/README.md) |
| 🪟 A teammate on **Windows**                         | **Comms Desktop**<br />`Comms-Desktop-Setup.exe`                       | The inbox in its own window, with notifications and an unread badge. [More](apps/desktop/README.md)      |
| 🍎 A teammate on a **Mac**                           | **Comms Desktop**<br />`Comms-Desktop-Mac.dmg`                         | Same, for Mac                                                                                            |
| 🐧 A teammate on **Linux**                           | **Comms Desktop**<br />`.AppImage` or `.deb`                           | Same, for Linux                                                                                          |
| ☁️ Hosting in the cloud                              | Docker image                                                           | Railway, Cloudflare, or any Docker host. [See below](#other-ways-to-host-it)                             |

> [!TIP]
> **New here?** Follow the [step-by-step setup guide](docs/setup.md): the office Mac first, then
> everyone else. About ten minutes in all.

### 1. The office Mac (recommended)

```
 Customers ⇄ iMessage ⇄ BlueBubbles ⇄ Comms ──── your team, in the app, a browser or Claude
             └──────────── all on this Mac ────────────┘          ↑
                                       free Cloudflare Tunnel ────┘ (optional, for outside access)
```

1. Download **Comms for Mac**, drag it to Applications and open it.
2. Follow the setup screens: sign in to Messages, install BlueBubbles (one button), keep the Mac
   awake, start. No Terminal, no accounts, no variables.
3. Create your admin account and click **Connect iMessage**.
4. Want it from anywhere, or in Claude and ChatGPT? Turn on **Remote access** in the app's
   settings for a free Cloudflare link.

The app bundles Postgres, Valkey (a free Redis), Comms and Cloudflare's tunnel, and keeps them
running. Photos and files stay on the Mac's own disk. Prefer Homebrew? See the
[Terminal route](deploy/mac-mini/README.md).

<details>
<summary><b>What it costs</b> (usually $0)</summary>

<br />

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

</details>

<details>
<summary><b>Backups</b></summary>

<br />

Turn on **Time Machine** for the Mac. Everything Comms keeps lives in
`~/Library/Application Support/Comms` (database, files, settings), and Time Machine copies it from
a point-in-time snapshot, which Postgres restores from cleanly.

</details>

### 2. Everyone else

Teammates install **Comms Desktop** (Windows, Mac or Linux). It lists the office Mac by itself when
they're on the same Wi-Fi, or takes the link from their invite, and updates itself. A browser at
`http://<office-mac>.local:3000` works just as well.

**Why Windows doesn't run the server:** iMessage only works on a Mac, so the Mac that sends your
iMessages is the natural home for Comms. Windows and Linux computers connect to it.

## Other ways to host it

Prefer the cloud, or want the inbox to keep serving while the office Mac is offline? Comms runs
anywhere Docker runs. BlueBubbles still needs a Mac with iMessage; the hosted Comms reaches it
over the internet.

| Option                       | What you get                                                                         | Guide                                             |
| ---------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------- |
| 🚂 **Railway**               | One project: Postgres, Redis and Comms. Two variables, both one-click references     | [Step by step](#deploy-to-railway-step-by-step)   |
| 🟠 **Cloudflare Containers** | Comms on Cloudflare, Postgres and Redis from Neon and Upstash, files in R2           | [deploy/cloudflare](deploy/cloudflare/README.md)  |
| 🟢 **Supabase**              | Supabase for the database and file storage, Comms on Railway, Cloudflare or your Mac | [Below](#use-supabase-for-the-database-and-files) |
| 🐳 **Docker**                | `docker compose up --build` runs the whole stack                                     | [Local development](#for-developers)              |

The whole config, on any host, is two variables:

```bash
DATABASE_URL=postgres://…
REDIS_URL=redis://…
```

Comms generates its own app secret on first boot, works out its public URL, and runs migrations
for you. Email, AI, files and OAuth are optional and set up later.

<a id="deploy-to-railway-step-by-step"></a>

<details>
<summary><b>Deploy to Railway, step by step</b> (about 5 minutes)</summary>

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

#### Before you begin

You'll need:

- A free [Railway](https://railway.com) account (sign in with GitHub).
- A **fork** of this repo on your own GitHub account (click **Fork** at the top of this page).
- A Mac signed into iMessage running [BlueBubbles](https://bluebubbles.app) — this is what
  connects Comms to iMessage. You can set this up after deploying (see
  [How the iMessage bridge works](#how-the-imessage-bridge-works)).

Nothing to install on your own computer — the whole app runs on Railway.

#### 1. Create the project from this repo

- Go to [railway.com](https://railway.com) → **New Project** → **Deploy from GitHub repo** → pick your fork of `comms`.
- Railway creates one service from the repo. We'll make this the **web** service in step 4.

#### 2. Add Postgres

- In the project, click **New** → **Database** → **Add PostgreSQL**. Leave it named **`Postgres`**.

#### 3. Add Redis

- Click **New** → **Database** → **Add Redis**. Leave it named **`Redis`**.

> Keep the default names `Postgres` and `Redis` — the variable references below use them. If you rename a database, update the references to match.

#### 4. Configure the web service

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

#### 5. Deploy & finish setup

- Railway builds and deploys all three services. The web service runs migrations automatically on its first deploy.
- Open the web service's domain (e.g. `https://your-app.up.railway.app`). You'll see the **first-run setup wizard** — create your admin account.
- Go to **Settings → Inboxes → Connect BlueBubbles** and paste your BlueBubbles server URL + password (see the next section).

That's it — you're live. 🎉

#### The minimal variables, explained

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

#### Optional: file attachments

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

#### Optional: the marketing site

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

#### Troubleshooting

- **Web crashes on boot with a DB/Redis error** → the variable references didn't resolve. Confirm `Postgres` and `Redis` are the exact service names, and that the three variables are set on the service.
- **Webhook didn't register when connecting BlueBubbles** → your app needs a public URL BlueBubbles can reach. Make sure you generated a domain (step 4d); then in **Settings → Inboxes** click **Re-register webhook**.
- **Messages don't arrive / send** → check the Comms service logs for `[comms] background worker`. The worker starts with the web server; Settings → Admin → Health shows whether it is alive.

#### Scaling out: a separate worker service

One service is plenty for a team inbox. If you want the queues on their own machine, add a
second service from the same repo with config file `apps/worker/railway.json` and the same two
variables, and set `COMMS_WORKER=separate` on the web service so it stops running its own.

</details>

<a id="deploy-to-cloudflare"></a>

<details>
<summary><b>Deploy to Cloudflare</b></summary>

<br />

Comms also runs on [Cloudflare Containers](https://developers.cloudflare.com/containers/): one
Worker in front of two containers (web and worker) built from the same `Dockerfile`. Postgres and
Redis come from an outside provider such as Neon and Upstash, and attachments can use R2. The
marketing site deploys as static assets with no containers.

Full guide: [`deploy/cloudflare/README.md`](deploy/cloudflare/README.md).

</details>

<a id="use-supabase-for-the-database-and-files"></a>

<details>
<summary><b>Use Supabase for the database and files</b></summary>

<br />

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

</details>

## Connect Claude or any agent (MCP)

Comms is an [MCP](https://modelcontextprotocol.io) server out of the box, at `/api/mcp` on your
own deployment. Open **Settings → API & MCP**, pick your app, click **Allow**. The app acts as you:
same permissions, your name and signature on anything it sends.

| App                   | How                                                                                                         |
| --------------------- | ----------------------------------------------------------------------------------------------------------- |
| Claude (web, desktop) | **Connect Claude** copies your URL and opens Claude's connectors page: Add custom connector, paste, Connect |
| ChatGPT               | **Connect ChatGPT** copies the URL and opens ChatGPT's connector settings: create, paste, Connect           |
| Cursor · VS Code      | One click: **Add to Cursor** / **Add to VS Code** installs it, then sign in when it asks                    |
| Claude Code           | `claude mcp add --transport http comms https://your-comms.example.com/api/mcp`                              |
| Anything else         | Give it `https://your-comms.example.com/api/mcp`; clients that support MCP auth sign in on their own        |

**You choose what it may do**, and can change it later without reconnecting:

| Level           | The app can…                                                                                                                                                 |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Full access** | Everything you can do, including replying to customers                                                                                                       |
| **Drafts only** | Read, triage, tag, assign, add notes and write drafts, but never send. Its replies wait for a person to press Send. The safe way to let an AI work the inbox |
| **Read only**   | Look, change nothing. Good for reports and briefings                                                                                                         |

> [!NOTE]
> Claude and ChatGPT reach your instance from the internet, so it needs a public **https** URL.
> On the office Mac, turn on **Remote access** (a free Cloudflare Tunnel).

<details>
<summary><b>All MCP tools, prompts and tokens</b></summary>

<br />

Scripts and clients without OAuth support can use a personal access token from the **Advanced**
section of the same page (`Authorization: Bearer comms_pat_…`).

Personal tokens take the same levels. The level is enforced in the server actions themselves, so the
MCP server, the REST API and anything added later all obey it.

| Tool                                                       | What it does                                                                               |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `inbox_overview`                                           | What needs doing: yours, unassigned, unread and waiting, snoozed, your drafts              |
| `list_conversations`                                       | The inbox, filtered by status, assignee, inbox, priority, tag, unread, SLA breach          |
| `search_conversations`                                     | Full-text search over messages, contacts, numbers and titles, optionally by status         |
| `get_conversation`                                         | Ticket state, contact, tags and recent messages (internal notes flagged)                   |
| `get_messages`                                             | Page back through older history                                                            |
| `send_reply`                                               | Message the customer over iMessage (respects STOP, the undo window, scheduling)            |
| `cancel_message`                                           | Stop a scheduled reply, or one still in its undo window                                    |
| `draft_reply`                                              | Leave a reply in the composer for a person to send, optionally shared for approval         |
| `list_drafts` · `send_shared_draft`                        | Your drafts and the team's shared ones; approve and send a shared draft                    |
| `add_internal_note`                                        | Private note for teammates, with @mention notifications                                    |
| `react_to_message`                                         | Send or remove an iMessage tapback (👍 ❤️ 😂 ‼️ ❓ 👎)                                     |
| `update_conversation`                                      | Status, priority, assignee, snooze                                                         |
| `bulk_update_conversations`                                | The same change on up to 100 conversations                                                 |
| `mark_conversation`                                        | Mark read or unread, mute, pin                                                             |
| `set_follow_up`                                            | Bring a thread back if the customer hasn't replied by a time ("friday 10am" works)         |
| `list_scheduled`                                           | Scheduled replies, follow-ups and snoozes, soonest first                                   |
| `tag_conversation`                                         | Add or remove tags by name (can create new ones, with permission)                          |
| `list_macros` · `apply_macro`                              | Find a macro; run its actions and send its text (or draft it, on a drafts-only connection) |
| `start_conversation`                                       | Text a new number or email                                                                 |
| `find_contacts`                                            | Find people by name, company, phone (any format) or email                                  |
| `get_contact` · `update_contact`                           | A person's details, facts and conversations; name them, add notes or facts                 |
| `lookup_customer`                                          | What connected apps (Shopify, Stripe, CRMs) know about the person                          |
| `get_report`                                               | Volume, response times, SLA, CSAT, AI share and per-teammate numbers (needs View reports)  |
| `list_inboxes` · `list_tags` · `list_teammates` · `whoami` | Lookups                                                                                    |

Every tool that takes a conversation also accepts its ticket number, like `#1042`.

It also ships ready-made prompts that show up in your AI app's prompt menu: **Catch me up**,
**Triage the inbox**, **Draft replies for me**, **Summarize a conversation** and **How is the team
doing?**.

The endpoint is stateless Streamable HTTP (plain JSON responses), so it works the same on Railway,
Cloudflare and a Mac Mini. Under the hood it is a standard OAuth 2.1 authorization server (discovery,
dynamic client registration, client ID metadata documents, PKCE, rotating refresh tokens).

</details>

## How the iMessage bridge works

```
 iPhone/Mac  ⇄  iMessage  ⇄  BlueBubbles server (your Mac)  ⇄  Comms  ⇄  your team
```

1. [BlueBubbles](https://docs.bluebubbles.app) runs on a Mac signed in to iMessage. Comms for Mac
   installs it for you; for a cloud-hosted Comms, expose it with a Cloudflare Tunnel, ngrok or your
   own domain.
2. Connect it in **Settings → Inboxes** (one click on the office Mac, or paste the server URL and
   password). Comms checks the connection, detects the Private API (reactions, typing, edits),
   registers its webhook and imports recent history.
3. Inbound messages arrive by webhook. Replies are queued and sent through a per-conversation lock,
   so several agents stay in sync.

Turn on the BlueBubbles **Private API** for reactions, typing indicators, edit and unsend, and read
receipts. Without it, Comms falls back to basic mode by itself.

<details>
<summary><b>Optional: backup Macs and failover</b></summary>

<br />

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

</details>

## For developers

<details>
<summary><b>Architecture</b></summary>

<br />

A pnpm monorepo, one Docker image, two runtime roles. In production the web server starts the
worker as a child process, so one service runs everything; set `COMMS_WORKER=separate` to run
the worker as its own service instead.

```
apps/
  web/        Next.js 15 (App Router): UI, API routes, server actions, auth
  worker/     BullMQ worker: inbound ingestion, outbound sends, attachments, backfill, heartbeats
  www/        Marketing site: deploys separately, depends on no workspace package
  mac/        Comms for Mac: the menu bar app that runs the whole server on the office Mac
  desktop/    Comms Desktop: the team app for Windows, Mac and Linux (Electron)
  desktop-tauri/  The same team app on the system web view (Tauri), a few MB instead of ~100
packages/
  db/         Drizzle ORM schema, migrations and client (Postgres)
  core/       Shared libs: config, crypto, Redis/queues, file storage, realtime, BlueBubbles client
  ai/         Claude-powered features (summarize, suggest reply, triage)
  enterprise/ Paid edition, separately licensed, never required to run Comms
```

- **Database:** Postgres via Drizzle ORM
- **Queues + realtime:** Redis (BullMQ for jobs, pub/sub for live UI updates over SSE)
- **Storage:** a folder on the machine (`STORAGE_DIR`, what the Mac app uses) or any
  S3-compatible store (Railway Storage Bucket, Cloudflare R2, Supabase Storage, MinIO, AWS S3)
- **Auth:** Auth.js (NextAuth v5): credentials, magic links and OAuth
- **UI:** Tailwind CSS, shadcn/ui and Framer Motion

</details>

<details>
<summary><b>Run it locally</b></summary>

<br />

The fastest way, the whole stack (Postgres, Redis, MinIO and Comms) in one command:

```bash
docker compose up --build       # then open http://localhost:3000
```

Or with pnpm. Prerequisites: Node 22+, pnpm 10+, and a local Postgres and Redis.

```bash
pnpm install
cp .env.example .env            # set DATABASE_URL and REDIS_URL (that's all)

pnpm --filter @comms/db build   # build the db package
pnpm db:generate                # generate the SQL migration from the schema
pnpm db:migrate                 # apply migrations

pnpm dev                        # runs web (http://localhost:3000) + worker
```

Open http://localhost:3000 and complete the setup wizard to create your admin account.

</details>

<details>
<summary><b>Useful scripts</b></summary>

<br />

| Command                                | Description                                                                                               |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `pnpm build`                           | Build all packages and apps                                                                               |
| `pnpm dev`                             | Run web + worker in watch mode                                                                            |
| `pnpm db:generate`                     | Generate a Drizzle migration from schema changes                                                          |
| `pnpm db:migrate`                      | Apply pending migrations                                                                                  |
| `pnpm db:studio`                       | Open Drizzle Studio                                                                                       |
| `pnpm typecheck`                       | Type-check the whole repo                                                                                 |
| `pnpm test`                            | Run the unit test suite (Vitest)                                                                          |
| `./scripts/smoke-test.sh`              | Boot the full Docker stack and verify it comes up healthy                                                 |
| `pnpm test:e2e`                        | After `pnpm build`, with an empty database: walk setup, invite, join, send, receive and MCP in a browser  |
| `pnpm --filter @comms/e2e screenshots` | After `pnpm build`, with an empty database: retake the README screenshots and GIF in `docs/assets/readme` |

</details>

## Roadmap

- [x] Command palette and keyboard shortcuts
- [x] WhatsApp and other channels (optional, through bridges)
- [ ] Outbound attachments and reactions from the UI
- [ ] SLA timers and reporting
- [ ] Saved views and advanced search
- [ ] Multi-tenant (hosted) mode

## License

Comms is **AGPLv3** — see [LICENSE](./LICENSE).

In practice, for almost everyone: run it for your team, free, forever, including
commercially, with no seat limit and no license key. Fork it, modify it, deploy it
anywhere. The one obligation the AGPL adds over the GPL only applies if you modify
Comms _and_ offer the modified version to other people over a network — then you owe
those users your changes. Running it unmodified, or keeping your changes internal to
your own company, requires nothing of you.

#### The one exception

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
