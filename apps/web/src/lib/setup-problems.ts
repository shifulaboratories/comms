/**
 * Turn a failure on the first-run page into something a person can act on.
 *
 * The setup page is the first thing anyone sees, and when it can't reach the
 * database the default is Next.js's blank "Application error". These are the
 * failures people actually hit on a new install, each with the fix for the
 * platform they are on. Pure, so it is tested without a database.
 */

export type Platform = 'railway' | 'cloudflare' | 'mac' | 'docker' | 'other';

export interface SetupProblem {
  title: string;
  detail: string;
  fix: string[];
}

export function detectPlatform(env: Record<string, string | undefined>): Platform {
  if (env.RAILWAY_ENVIRONMENT || env.RAILWAY_PUBLIC_DOMAIN || env.RAILWAY_PROJECT_ID) {
    return 'railway';
  }
  if (env.COMMS_PLATFORM === 'cloudflare') return 'cloudflare';
  if (env.COMMS_LOCAL_BLUEBUBBLES_FILE) return 'mac';
  if (env.COMMS_DOCKER) return 'docker';
  return 'other';
}

function errorText(err: unknown): string {
  const parts: string[] = [];
  let cur: unknown = err;
  // Drizzle and pg wrap the useful message in `cause`.
  for (let i = 0; i < 4 && cur; i++) {
    if (cur instanceof Error) {
      parts.push(cur.message);
      const code = (cur as { code?: unknown }).code;
      if (typeof code === 'string') parts.push(code);
      cur = (cur as { cause?: unknown }).cause;
    } else {
      parts.push(String(cur));
      break;
    }
  }
  return parts.join(' | ');
}

const RESTART: Record<Platform, string> = {
  railway: 'Open the Comms service in Railway and choose Redeploy.',
  cloudflare: 'Run `npx wrangler deploy` again in deploy/cloudflare.',
  mac: 'Choose Restart in the Comms menu bar icon.',
  docker: 'Run `docker compose restart web`.',
  other: 'Restart Comms.',
};

const DB_SETTING: Record<Platform, string> = {
  railway:
    'In Railway, open the Comms service → Variables and make sure DATABASE_URL is a reference to your Postgres service.',
  cloudflare:
    'Check the Postgres URL with `npx wrangler secret put DATABASE_URL`. Neon and Supabase URLs need `?sslmode=require` on the end.',
  mac: 'Comms for Mac runs its own database. If this keeps happening, Settings → "Show logs" in the menu bar app has the details.',
  docker: 'Check that the postgres container is running: `docker compose ps`.',
  other: 'Check DATABASE_URL and that Postgres is running and reachable from this machine.',
};

export function explainSetupFailure(err: unknown, platform: Platform): SetupProblem {
  const text = errorText(err);

  if (/relation "?[\w.]+"? does not exist|42P01/i.test(text)) {
    return {
      title: 'The database is empty',
      detail: "Comms reached Postgres, but its tables haven't been created yet.",
      fix: [
        platform === 'other' || platform === 'docker'
          ? 'Run `pnpm db:migrate` (or `node packages/db/dist/migrate.js` in the image), then reload this page.'
          : `Tables are created when Comms starts. ${RESTART[platform]}`,
      ],
    };
  }

  if (/password authentication failed|28P01|28000|no pg_hba\.conf/i.test(text)) {
    return {
      title: "The database didn't accept the password",
      detail: 'Postgres is up, but the user or password in DATABASE_URL is wrong.',
      fix: [DB_SETTING[platform], RESTART[platform]],
    };
  }

  if (/database "[^"]+" does not exist|3D000/i.test(text)) {
    return {
      title: "The database named in DATABASE_URL doesn't exist",
      detail: 'Postgres is up, but has no database by that name.',
      fix: [
        'Create it (for example `createdb comms`), or fix the name at the end of DATABASE_URL.',
        RESTART[platform],
      ],
    };
  }

  if (
    /ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|getaddrinfo|connect timeout|Connection terminated/i.test(
      text,
    )
  ) {
    return {
      title: "Comms can't reach its database",
      detail: 'Nothing answered at the address in DATABASE_URL.',
      fix: [DB_SETTING[platform], RESTART[platform]],
    };
  }

  if (/DATABASE_URL|Missing required runtime configuration|can't start/i.test(text)) {
    return {
      title: 'No database is set up',
      detail: 'DATABASE_URL is empty, so Comms has nowhere to keep your workspace.',
      fix: [DB_SETTING[platform], RESTART[platform]],
    };
  }

  return {
    title: "Comms couldn't finish loading",
    detail: text.slice(0, 300) || 'An unknown error.',
    fix: [RESTART[platform], 'If it keeps happening, the server log has the full error.'],
  };
}
