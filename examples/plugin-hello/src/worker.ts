import { createRemoteHandler } from '@comms/plugin-sdk';
import plugin from './plugin';

/**
 * Deploy with `wrangler deploy`, then in Comms: Settings → Admin → Apps →
 * Install an app by URL → paste the worker URL. Comms shows a signing secret
 * once; save it with `wrangler secret put COMMS_SECRET`.
 */
export default {
  fetch(req: Request, env: { COMMS_SECRET: string }) {
    return createRemoteHandler(plugin, { secret: env.COMMS_SECRET })(req);
  },
};
