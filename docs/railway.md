# Deploy to Railway

About five minutes. You'll create **one Railway project with three services**: Postgres, Redis,
and Comms itself (the web server also runs the background worker). You don't type a single value
yourself.

> [!TIP]
> **The whole config is two variables**, both one-click references:
>
> ```bash
> DATABASE_URL=${{ Postgres.DATABASE_URL }}
> REDIS_URL=${{ Redis.REDIS_URL }}
> ```
>
> Comms generates and stores its own app secret on first boot, derives its public URL from
> Railway's domain, and runs database migrations for you. Email, AI, attachments and OAuth are
> optional and added later.

## Before you begin

- A free [Railway](https://railway.com) account (sign in with GitHub).
- A **fork** of [the Comms repo](https://github.com/shifulaboratories/comms) on your own GitHub
  account.
- A Mac signed in to iMessage running [BlueBubbles](https://bluebubbles.app). You can set this up
  after deploying: see [iMessage and BlueBubbles](bluebubbles.md#a-cloud-hosted-comms).

Nothing to install on your own computer.

## 1. Create the project from the repo

Go to [railway.com](https://railway.com) → **New Project** → **Deploy from GitHub repo** → pick
your fork of `comms`. Railway creates one service from the repo; it becomes the Comms service in
step 4.

## 2. Add Postgres

In the project, click **New** → **Database** → **Add PostgreSQL**. Leave it named **`Postgres`**.

## 3. Add Redis

Click **New** → **Database** → **Add Redis**. Leave it named **`Redis`**.

> Keep the default names `Postgres` and `Redis`: the variable references below use them. If you
> rename a database, update the references to match.

## 4. Configure the Comms service

Open the repo service from step 1, then:

1. **Point it at the web config.** Settings → **Config-as-code / Railway Config File** → set the
   path to `apps/web/railway.json`. Railway then builds the Docker image, runs migrations before
   each deploy, starts the web server and health-checks `/api/health`.
2. **Set the variables.** **Variables** → **Raw Editor** → paste exactly:

   ```bash
   DATABASE_URL=${{ Postgres.DATABASE_URL }}
   REDIS_URL=${{ Redis.REDIS_URL }}
   ```

3. **Give it a public URL.** Settings → **Networking** → **Generate Domain**.

## 5. Deploy and finish setup

Railway builds and deploys all three services. Open the Comms service's domain (for example
`https://your-app.up.railway.app`), and the first-run setup wizard asks you to create the admin
account. Then go to **Settings → Inboxes → Connect BlueBubbles** and paste your BlueBubbles server
URL and password.

## Variables

| Variable                | Required? | What to set                             | Why                                                                      |
| ----------------------- | --------- | --------------------------------------- | ------------------------------------------------------------------------ |
| `DATABASE_URL`          | Yes       | `${{ Postgres.DATABASE_URL }}`          | Connects to Postgres                                                     |
| `REDIS_URL`             | Yes       | `${{ Redis.REDIS_URL }}`                | Queues and live updates                                                  |
| _(app secret)_          | Automatic |                                         | Generated and stored in the database on first boot                       |
| _(public URL)_          | Automatic |                                         | Derived from Railway's generated domain                                  |
| `APP_SECRET`            | Optional  | `${{ secret(48) }}` (a shared variable) | Keeps the encryption key out of the database. Recommended for production |
| `ANTHROPIC_API_KEY`     | Optional  | your Claude API key                     | AI summaries, draft replies and auto-triage                              |
| `S3_*`                  | Optional  | from a Storage Bucket                   | File attachments (below)                                                 |
| `SMTP_*`                | Optional  | your mail provider                      | Magic-link sign-in, invites, notifications                               |
| `GOOGLE_*` / `GITHUB_*` | Optional  | OAuth app credentials                   | Google or GitHub sign-in                                                 |

Storage, Google/GitHub sign-in, email, AI, voice-memo transcription and AI memory can all be set
up in **Settings → Admin → Config** instead, with no redeploy. A variable set here always wins.
Everything else is in the [configuration reference](../.env.example).

## File attachments (optional)

Attachments need storage. The easiest on Railway is a native **Storage Bucket**
(**New → Storage Bucket**). Add these to the Comms service, mapping the bucket's variables:

```bash
S3_ENDPOINT=${{ Bucket.ENDPOINT }}
S3_BUCKET=${{ Bucket.BUCKET_NAME }}
S3_ACCESS_KEY_ID=${{ Bucket.ACCESS_KEY_ID }}
S3_SECRET_ACCESS_KEY=${{ Bucket.SECRET_ACCESS_KEY }}
S3_REGION=auto
```

Open the bucket's **Variables** tab to confirm the exact names. Any S3-compatible store works too:
Cloudflare R2, Backblaze B2, AWS S3, Supabase Storage.

No bucket? A Railway **Volume** works while Comms runs as one service: mount a volume on the Comms
service (say at `/data`) and set `STORAGE_DIR=/data/files`. Skip this if you run a separate worker
service, since the two can't share one volume.

## Scaling out: a separate worker

One service is plenty for a team inbox. To put the queues on their own machine, add a second
service from the same repo with config file `apps/worker/railway.json` and the same two
variables, and set `COMMS_WORKER=separate` on the web service.

## The marketing site (optional)

`apps/www` is a separate site and not part of the services above. To deploy it, add another
service from the same repo with config file `apps/www/railway.json` and the build variable
`NEXT_PUBLIC_SITE_URL=https://your-domain`. It needs no database and none of the app's variables.

## If something's off

- **Comms crashes on boot with a database or Redis error.** The variable references didn't
  resolve. Check that `Postgres` and `Redis` are the exact service names.
- **The webhook didn't register when connecting BlueBubbles.** Comms needs a public URL
  BlueBubbles can reach: generate a domain (step 4), then click **Re-register webhook** on the
  connection in **Settings → Inboxes**.
- **Messages don't arrive or send.** Check the service logs for `[comms] background worker`.
  **Settings → Admin → Health** shows whether the worker is alive.

More in [Troubleshooting](troubleshooting.md).
