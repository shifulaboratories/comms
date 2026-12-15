# Choose where it runs

Comms runs in one of two shapes. Either way, **BlueBubbles needs a Mac signed in to iMessage**:
that part never moves to the cloud, because iMessage only works on a Mac.

| Option                                                  | Best for                                                              | What it costs                    |
| ------------------------------------------------------- | --------------------------------------------------------------------- | -------------------------------- |
| **[The office Mac](setup.md)** (recommended)            | Most teams. Everything on one Mac, no accounts, no Terminal           | $0 beyond the Mac                |
| [Mac mini, by hand](../deploy/mac-mini/README.md)       | People who want Homebrew-managed Postgres and Redis                   | $0                               |
| [Railway](railway.md)                                   | The inbox keeps serving while the office Mac is offline               | Railway usage                    |
| [Cloudflare Containers](../deploy/cloudflare/README.md) | Teams already on Cloudflare; Postgres and Redis from Neon and Upstash | Workers Paid plan plus providers |
| [Docker and Supabase](docker.md)                        | Any Docker host, or Supabase for the database and files               | Your host                        |

## The office Mac

```
 Customers ⇄ iMessage ⇄ BlueBubbles ⇄ Comms ──── your team, in the app, a browser or Claude
             └──────────── all on this Mac ────────────┘          ↑
                                       free Cloudflare Tunnel ────┘ (optional, for outside access)
```

Comms for Mac bundles Postgres, Valkey (a free Redis), Comms and Cloudflare's tunnel, and keeps
them running. Photos and files stay on the Mac's own disk. The Mac is a server: people usually
reach it over the network or remote desktop, and nobody needs to use it as their computer.

| What                                                                    | Needed?                        | Cost                                                                        |
| ----------------------------------------------------------------------- | ------------------------------ | --------------------------------------------------------------------------- |
| A Mac that stays on (a Mac mini is ideal) plus an Apple ID for iMessage | Yes, for iMessage on any setup | the Mac you already have                                                    |
| Database, queue, file storage                                           | Yes                            | $0, they run on the Mac                                                     |
| Access from outside the office, https for Claude and ChatGPT            | Optional                       | $0 with a Cloudflare quick link (the address changes when the Mac restarts) |
| A permanent address like `inbox.yourbusiness.com`                       | Optional                       | a domain, about $10 a year; the Cloudflare tunnel itself is free            |
| AI replies, summaries, autopilot                                        | Optional                       | your Anthropic API usage                                                    |
| Magic-link sign-in and email invites                                    | Optional                       | any SMTP provider, most have a free tier; passwords work without it         |
| WhatsApp, Signal, Instagram and more                                    | Optional                       | free with a Beeper account ([how](channels.md))                             |

## In the cloud

```
 Customers ⇄ iMessage ⇄ BlueBubbles (office Mac) ──https──▶ Comms (Railway, Cloudflare, Docker)
                                                                 ▲
                                                   your team ────┘
```

Comms runs anywhere Docker runs, from the repo's root `Dockerfile`. BlueBubbles still runs on a
Mac with iMessage, and the hosted Comms reaches it over the internet: BlueBubbles gives the Mac an
`https://` address, and Comms registers a webhook back to itself. See
[iMessage and BlueBubbles](bluebubbles.md#a-cloud-hosted-comms).

The whole config, on any host, is two variables:

```bash
DATABASE_URL=postgres://…
REDIS_URL=redis://…
```

Comms generates its own app secret on first boot, works out its public URL (from Railway, or
from the address you first open it at; change it in Settings → Admin), and runs migrations for you. Email, AI, files and OAuth
are optional and set up later. Every variable is listed in the
[configuration reference](../.env.example).

## One service or two

In production the web server starts the background worker as a child process, so **one service
runs everything**. To put the queues on their own machine, run `apps/worker` as a second service
with the same variables, and set `COMMS_WORKER=separate` on the web service so it stops running
its own. Cloudflare does this for you. With two services, attachments need S3-compatible storage,
since the two can't share one disk.
