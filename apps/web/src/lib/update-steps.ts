/**
 * How to update this server, in the words its admin needs. Shown next to
 * "vX available" in the admin panel. Every path runs the database upgrade by
 * itself on start (all pending migrations, in order, rolled back on failure),
 * so none of them has a "now migrate" step, whatever version it starts from.
 */
export type InstallType = 'mac' | 'docker' | 'railway' | 'cloudflare' | 'source';

/**
 * Comms for Mac, the Docker image and the Cloudflare deploy each set
 * COMMS_INSTALL. Railway runs the Docker image, so its own variables win.
 */
export function detectInstall(env: Record<string, string | undefined> = process.env): InstallType {
  const declared = env.COMMS_INSTALL?.trim().toLowerCase();
  if (declared === 'mac' || declared === 'cloudflare') return declared;
  if (env.RAILWAY_ENVIRONMENT || env.RAILWAY_PROJECT_ID || env.RAILWAY_SERVICE_ID) return 'railway';
  if (declared === 'docker' || declared === 'railway' || declared === 'source') return declared;
  return 'source';
}

export interface UpdateSteps {
  title: string;
  steps: string[];
  /** A command to copy, when there is one. */
  command?: string;
  /** Can it update itself without anyone doing anything? */
  automatic?: string;
}

export function updateSteps(install: InstallType): UpdateSteps {
  switch (install) {
    case 'mac':
      return {
        title: 'Comms for Mac',
        steps: [
          'On the Mac running Comms, click the Comms icon in the menu bar.',
          'Choose "Install update and restart". Comms backs up the database, installs, and restarts in about a minute.',
        ],
      };
    case 'docker':
      return {
        title: 'Docker',
        steps: ['In the folder with docker-compose.yml, run:'],
        command: 'docker compose pull && docker compose up -d',
        automatic:
          'To update by itself, add the nightly cron line from docs/updating.md. A backup is taken before each upgrade.',
      };
    case 'railway':
      return {
        title: 'Railway',
        steps: [
          'If your services run the Comms image (ghcr.io/shifulaboratories/comms), Railway updates them in your maintenance window once auto updates are on: service → Settings → Source → Configure Auto Updates.',
          'If they deploy from a GitHub repo, open your Railway project and apply the "Update available" notice, or sync your fork with the latest release.',
        ],
      };
    case 'cloudflare':
      return {
        title: 'Cloudflare',
        steps: ['In your copy of the repo, pull the new release and deploy again:'],
        command: 'git pull && cd deploy/cloudflare && npx wrangler deploy',
      };
    default:
      return {
        title: 'From source',
        steps: ['In the Comms folder, fetch the new release, rebuild and restart:'],
        command: 'git pull && pnpm install && pnpm build && pnpm start',
      };
  }
}
