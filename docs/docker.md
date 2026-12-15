# Docker and Supabase

## Docker

Comms is one Docker image, built from the repo's root `Dockerfile`. The same image runs on
Railway, Cloudflare and any Docker host.

The whole stack (Postgres, Redis, MinIO for files, and Comms) in one command:

```bash
git clone https://github.com/shifulaboratories/comms.git
cd comms
docker compose up --build       # then open http://localhost:3000
```

Compose runs migrations before starting Comms, then serves it on port 3000. For a server you
keep, change the passwords in `docker-compose.yml`. There's no address to configure: Comms uses
the one you open it at, and **Settings → Admin → Config → Public address** changes it. (`APP_URL`
still works and wins when set.)

To run the image on your own host instead, give it at least:

```bash
docker run -p 3000:3000 \
  -e DATABASE_URL=postgres://… \
  -e REDIS_URL=redis://… \
  comms:local
```

Add `STORAGE_DIR` with a mounted volume, or the `S3_*` variables, for photos and files. See the
[configuration reference](../.env.example).

## Supabase for the database and files

Comms needs a plain Postgres database, and a Supabase project is one, so it can stand in for
Railway's Postgres (or the Mac's) wherever Comms runs. Redis still comes from your host (Railway
Redis, Upstash, or the Mac).

1. In Supabase, open **Connect** and copy the **Session pooler** connection string (port 5432).
   Set it as `DATABASE_URL`. Use the session pooler or the direct connection, not the transaction
   pooler on port 6543, so migrations run cleanly.
2. Optional, for photos and files: create a private bucket under **Storage**, then under
   **Storage → Settings → S3 connection** create an access key and set `S3_ENDPOINT` (the endpoint
   shown there), `S3_REGION` (the project's region), `S3_BUCKET`, `S3_ACCESS_KEY_ID` and
   `S3_SECRET_ACCESS_KEY`.

Migrations create everything on first boot. The only extension used is `pg_trgm`, which Supabase
includes.

## Run it from source

For development. You need Node 22+, pnpm 10+, and a local Postgres and Redis.

```bash
pnpm install
cp .env.example .env            # set DATABASE_URL and REDIS_URL (that's all)
pnpm build                      # build the packages
pnpm db:migrate                 # apply migrations
pnpm dev                        # web on http://localhost:3000, plus the worker
```

Open http://localhost:3000 and complete the setup wizard. More in
[CONTRIBUTING.md](../CONTRIBUTING.md).
