import { z } from 'zod';
import { effectiveEnv, storedSettingsVersion } from './stored-settings.js';

/**
 * Centralized, validated configuration. The design goal is "only two required
 * env vars": DATABASE_URL / REDIS_URL come from referenced services. The app
 * secret is generated and stored in the database on first boot (it is NOT a
 * required var), and the public URL is derived from RAILWAY_PUBLIC_DOMAIN.
 * Everything else (SMTP, OAuth, S3, AI) is optional and configured later.
 */
const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),

  DATABASE_URL: z.string().min(1).optional(),
  REDIS_URL: z.string().min(1).optional(),

  // Single shared secret used for session signing + encrypting integration
  // credentials at rest. On Railway this is generated with ${{ secret() }}.
  APP_SECRET: z.string().min(16).optional(),
  AUTH_SECRET: z.string().min(16).optional(),

  // Public URL handling. Prefer an explicit APP_URL; otherwise derive from Railway.
  APP_URL: z.string().url().optional(),
  RAILWAY_PUBLIC_DOMAIN: z.string().optional(),
  // Where BlueBubbles should send its webhooks, when that differs from the
  // public URL. The Mac app sets it to http://localhost:<port> so messages from
  // BlueBubbles on the same Mac never leave the machine, even when APP_URL is
  // a public https address behind a tunnel. Defaults to the public URL.
  WEBHOOK_BASE_URL: z.string().url().optional(),
  PORT: z.coerce.number().default(3000),

  // S3-compatible object storage (Railway Storage Bucket, R2, MinIO, AWS, …).
  // Optional: when unset, attachment storage is disabled but messaging still works.
  S3_ENDPOINT: z.string().optional(),
  S3_REGION: z.string().default('auto'),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  S3_BUCKET: z.string().optional(),
  S3_FORCE_PATH_STYLE: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  // Keep attachments on this machine's own disk instead of S3: an absolute
  // folder path. Made for one-machine installs (the Mac app sets it), where
  // the web server and worker share a disk. S3 wins when both are set.
  STORAGE_DIR: z.string().optional(),

  // AI features (summarization, suggested replies, auto-triage). Optional —
  // when ANTHROPIC_API_KEY is unset, AI features are disabled and degrade cleanly.
  ANTHROPIC_API_KEY: z.string().optional(),
  AI_MODEL: z.string().default('claude-sonnet-5'),

  // Outbound send pacing: minimum ms between sends per connection, to stay under
  // Apple's iMessage throttling. Applied globally per BlueBubbles number.
  SEND_MIN_INTERVAL_MS: z.coerce.number().default(800),

  // Hard send ceilings per connection (i.e. per Apple ID). Automated/high-volume
  // sending from one consumer Apple ID risks silent delivery degradation and
  // account bans (see the Sendblue/LoopMessage per-ID ceilings — low hundreds
  // per day). Sends beyond the cap are delayed, not dropped. Set 0 to disable.
  SEND_HOURLY_CAP: z.coerce.number().default(50),
  SEND_DAILY_CAP: z.coerce.number().default(300),

  // Voice-memo transcription. Optional and provider-agnostic: any
  // OpenAI-compatible /audio/transcriptions endpoint works. Anthropic's API
  // cannot accept audio, so this is necessarily a second provider. Unset means
  // we still use Apple's free on-device transcript when the sender's device
  // produced one — only the fallback is disabled.
  TRANSCRIPTION_API_KEY: z.string().optional(),
  TRANSCRIPTION_BASE_URL: z.string().default('https://api.groq.com/openai/v1'),
  TRANSCRIPTION_MODEL: z.string().default('whisper-large-v3-turbo'),
  TRANSCRIPTION_MAX_BYTES: z.coerce.number().default(24 * 1024 * 1024),

  // Undo-send: outbound messages sit in a delayed queue for this many seconds
  // before the worker picks them up, during which the sender can retract them.
  // 0 disables the window (sends dispatch immediately).
  UNDO_SEND_SECONDS: z.coerce.number().default(8),

  // SMTP (magic-link sign-in, invites, notifications). Optional.
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().optional(),
  SMTP_USER: z.string().optional(),
  SMTP_PASSWORD: z.string().optional(),
  SMTP_FROM: z.string().optional(),

  // Google / GitHub sign-in. Optional; also settable in Settings → Admin.
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  GITHUB_ID: z.string().optional(),
  GITHUB_SECRET: z.string().optional(),

  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
});

export type RawEnv = z.infer<typeof schema>;

let cached: AppConfig | undefined;
let cachedVersion = -1;

export interface AppConfig extends RawEnv {
  appUrl: string;
  /**
   * True when the environment named the public URL (APP_URL, or Railway's
   * domain). When false, `appUrl` is only the localhost fallback and the
   * address saved in the database wins (see resolvePublicUrl in @comms/db).
   */
  appUrlExplicit: boolean;
  /** Base URL for webhooks BlueBubbles calls (WEBHOOK_BASE_URL, else appUrl). */
  webhookBaseUrl: string;
  appSecret: string;
  authSecret: string;
  storageEnabled: boolean;
  /** Where attachments live: S3-compatible storage, this machine's disk, or nowhere. */
  storageDriver: 's3' | 'disk' | null;
  smtpEnabled: boolean;
  aiEnabled: boolean;
  transcriptionEnabled: boolean;
  googleSignIn: boolean;
  githubSignIn: boolean;
}

function resolveAppUrl(env: RawEnv): string {
  if (env.APP_URL) return env.APP_URL.replace(/\/$/, '');
  if (env.RAILWAY_PUBLIC_DOMAIN) return `https://${env.RAILWAY_PUBLIC_DOMAIN}`;
  return `http://localhost:${env.PORT}`;
}

/**
 * Parse and cache config. Throws with a readable summary if validation fails.
 * `requireRuntime` enforces the vars needed to actually run (DB/Redis/secret);
 * keep it false for build-time contexts where those aren't present yet.
 */
export function loadConfig(requireRuntime = false): AppConfig {
  // Settings saved in the app fill unset variables; rebuild when they change.
  const version = storedSettingsVersion();
  if (cached && cachedVersion === version) return cached;

  const parsed = schema.safeParse(effectiveEnv(process.env));
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  - ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  const env = parsed.data;

  const appSecret = env.APP_SECRET ?? env.AUTH_SECRET;
  const authSecret = env.AUTH_SECRET ?? env.APP_SECRET;

  if (requireRuntime) {
    // APP_SECRET is intentionally NOT required — when unset, the app generates and
    // persists one in the database on first boot (see @comms/db ensureAppSecret),
    // which sets process.env.APP_SECRET before this runs. Only the datastores are
    // truly required, and on Railway both are one-click references.
    const missing: string[] = [];
    if (!env.DATABASE_URL) missing.push('DATABASE_URL');
    if (!env.REDIS_URL) missing.push('REDIS_URL');
    if (missing.length) throw new Error(describeMissingConfig(missing, process.env));
  }

  const s3Configured = Boolean(
    env.S3_ENDPOINT && env.S3_ACCESS_KEY_ID && env.S3_SECRET_ACCESS_KEY && env.S3_BUCKET,
  );
  const diskConfigured = Boolean(env.STORAGE_DIR?.trim());
  const storageDriver = s3Configured ? 's3' : diskConfigured ? 'disk' : null;

  cached = {
    ...env,
    appUrl: resolveAppUrl(env),
    appUrlExplicit: Boolean(env.APP_URL || env.RAILWAY_PUBLIC_DOMAIN),
    webhookBaseUrl: (env.WEBHOOK_BASE_URL ?? resolveAppUrl(env)).replace(/\/$/, ''),
    appSecret: appSecret ?? 'insecure-dev-secret-change-me',
    authSecret: authSecret ?? 'insecure-dev-secret-change-me',
    storageEnabled: storageDriver !== null,
    storageDriver,
    smtpEnabled: Boolean(env.SMTP_HOST && env.SMTP_FROM),
    aiEnabled: Boolean(env.ANTHROPIC_API_KEY),
    transcriptionEnabled: Boolean(env.TRANSCRIPTION_API_KEY),
    googleSignIn: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
    githubSignIn: Boolean(env.GITHUB_ID && env.GITHUB_SECRET),
  };
  cachedVersion = version;
  return cached;
}

/**
 * The startup error for a missing datastore, worded for the platform this is
 * running on. "Set DATABASE_URL" is no help to someone who installed the Mac
 * app and has never seen an environment variable, and on Railway the fix is a
 * click in the dashboard rather than a value to type.
 */
export function describeMissingConfig(
  missing: string[],
  env: Record<string, string | undefined>,
): string {
  const what = missing.join(' and ');
  const lines = [`Comms can't start: ${what} ${missing.length > 1 ? 'are' : 'is'} not set.`];
  if (env.RAILWAY_ENVIRONMENT || env.RAILWAY_PUBLIC_DOMAIN || env.RAILWAY_PROJECT_ID) {
    lines.push(
      'On Railway: open this service → Variables → "Add a variable reference" and pick the ' +
        'Postgres DATABASE_URL and Redis REDIS_URL. Deploying from the Comms template wires both for you.',
    );
  } else if (env.COMMS_PLATFORM === 'cloudflare') {
    lines.push(
      'On Cloudflare: run `npx wrangler secret put DATABASE_URL` and `npx wrangler secret put REDIS_URL` ' +
        'in deploy/cloudflare, then `npx wrangler deploy`.',
    );
  } else if (env.COMMS_LOCAL_BLUEBUBBLES_FILE) {
    lines.push(
      'In Comms for Mac these are set for you. Choose Restart in the Comms menu bar icon; ' +
        'if it keeps happening, Settings → "Show logs" has the details.',
    );
  } else {
    lines.push(
      'Set them in your environment or .env file, for example:',
      '  DATABASE_URL=postgresql://postgres:postgres@localhost:5432/comms',
      '  REDIS_URL=redis://localhost:6379',
      '`docker compose up` from the repo root starts Postgres and Redis with these already set.',
    );
  }
  lines.push('Everything else is optional and can be set up inside the app.');
  return lines.join('\n');
}

/** Reset the cache (tests only). */
export function _resetConfigCache() {
  cached = undefined;
  cachedVersion = -1;
}
