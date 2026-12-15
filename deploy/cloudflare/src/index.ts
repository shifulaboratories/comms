import { Container, getContainer } from '@cloudflare/containers';

/**
 * Comms on Cloudflare.
 *
 * The app is a long-running Node service (Next.js) plus a BullMQ worker, so it
 * can't run as a Worker script — both run as Cloudflare Containers built from
 * the repo's root Dockerfile, the same image Railway and docker-compose use.
 * This Worker is only the front door:
 *
 *   request ─▶ Worker ─▶ CommsWeb container (next start, :3000)
 *   cron    ─▶ Worker ─▶ CommsWorker container (BullMQ, no port)
 *
 * Postgres and Redis are not Cloudflare products, so DATABASE_URL and
 * REDIS_URL point at an external provider (Neon/Supabase, Upstash…).
 * Attachments can use R2 through its S3 API — no code change, just S3_* vars.
 */

interface Env {
  WEB: DurableObjectNamespace<CommsWeb>;
  WORKER: DurableObjectNamespace<CommsWorker>;
  // Everything else is a plain var or secret, forwarded to the containers.
  [key: string]: unknown;
}

/**
 * Every string var and secret on the Worker becomes an env var in both
 * containers, so configuring Comms here works exactly like on Railway: set
 * DATABASE_URL and REDIS_URL, plus any optional APP_URL/SMTP_/S3_/OAuth keys.
 * Bindings (the container namespaces) are objects and are skipped.
 */
function containerEnv(env: Env): Record<string, string> {
  const out: Record<string, string> = {
    NODE_ENV: 'production',
    NEXT_TELEMETRY_DISABLED: '1',
    COMMS_PLATFORM: 'cloudflare',
  };
  for (const [key, value] of Object.entries(env)) {
    if (typeof value === 'string' && value !== '') out[key] = value;
  }
  return out;
}

// APP_URL is optional: the web container reads the address from each request
// (forwarded below) and remembers it for the worker, so the workers.dev URL or
// a custom domain works without a second deploy.
const REQUIRED = ['DATABASE_URL', 'REDIS_URL'] as const;

function missingConfig(env: Env): string[] {
  return REQUIRED.filter((key) => typeof env[key] !== 'string' || env[key] === '');
}

export class CommsWeb extends Container<Env> {
  defaultPort = 3000;
  // Idle web containers sleep; the next request (or BlueBubbles webhook)
  // wakes one in a few seconds. Open SSE streams count as activity.
  sleepAfter = '30m';
  // Migrations run before every boot — the equivalent of Railway's
  // preDeployCommand. Drizzle skips already-applied ones, so this is a no-op
  // on all but the first boot after a schema change. `next` is called
  // directly rather than through pnpm: the runtime image has no cached pnpm
  // and corepack would fetch one from npm on every cold start.
  entrypoint = [
    'sh',
    '-c',
    'node packages/db/dist/migrate.js && exec apps/web/node_modules/.bin/next start apps/web -p 3000 -H 0.0.0.0',
  ];

  constructor(ctx: DurableObjectState<{}>, env: Env) {
    super(ctx, env);
    // The web container sleeps when idle; the always-on CommsWorker container
    // runs the queues, so the web server must not start its own.
    this.envVars = { ...containerEnv(env), PORT: '3000', COMMS_WORKER: 'separate' };
  }
}

export class CommsWorker extends Container<Env> {
  // The queue worker listens on nothing; it only needs to stay up. The cron
  // below renews this every minute, so it only lapses if crons stop firing.
  sleepAfter = '5m';
  entrypoint = ['node', 'apps/worker/dist/index.js'];

  constructor(ctx: DurableObjectState<{}>, env: Env) {
    super(ctx, env);
    this.envVars = containerEnv(env);
  }

  /** Start the worker if it isn't running (first deploy, crash, host restart). */
  async keepAlive(): Promise<string> {
    const { status } = await this.getState();
    if (status !== 'running' && status !== 'healthy') await this.start();
    this.renewActivityTimeout();
    return status;
  }
}

/**
 * Tell the container which address the visitor used. Inside, the request
 * arrives from the Worker, so without these Comms would only see an internal
 * host and fall back to localhost for invite links and BlueBubbles webhooks.
 */
function withForwardedHost(request: Request): Request {
  const url = new URL(request.url);
  const headers = new Headers(request.headers);
  headers.set('x-forwarded-host', url.host);
  headers.set('x-forwarded-proto', url.protocol.replace(':', ''));
  return new Request(request, { headers });
}

// One web and one worker instance, matching `numReplicas: 1` on Railway —
// migrations run on web boot and assume nothing else is booting alongside.
const SINGLETON = 'comms';

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const missing = missingConfig(env);
    if (missing.length) {
      return new Response(
        `Comms is almost ready. Set ${missing.join(' and ')} on this Worker with ` +
          `${missing.map((k) => `\`npx wrangler secret put ${k}\``).join(' and ')} in deploy/cloudflare, ` +
          'then run `npx wrangler deploy`. See deploy/cloudflare/README.md.',
        { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8' } },
      );
    }
    // Any traffic also nudges the worker, so a fresh deploy doesn't wait for
    // the first cron tick before messages start flowing.
    ctx.waitUntil(
      getContainer(env.WORKER, SINGLETON)
        .keepAlive()
        .catch(() => {}),
    );
    return getContainer(env.WEB, SINGLETON).fetch(withForwardedHost(request));
  },

  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    if (missingConfig(env).length) return;
    ctx.waitUntil(getContainer(env.WORKER, SINGLETON).keepAlive());
  },
} satisfies ExportedHandler<Env>;
