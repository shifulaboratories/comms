import { logger } from '@comms/core';
import { getLoadedByPluginId, verifyTeamsRequest } from '@comms/plugins';
import { handleTeamsActivity, type TeamsActivity } from '@/server/chat/teams';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const log = logger.child({ route: 'teams-messages' });

/** The bot's messaging endpoint: everything Teams tells the bot arrives here. */
export async function POST(req: Request) {
  let activity: TeamsActivity;
  try {
    activity = (await req.json()) as TeamsActivity;
  } catch {
    return new Response('Bad Request', { status: 400 });
  }
  const app = await getLoadedByPluginId('teams');
  if (!app) return new Response('Unauthorized', { status: 401 });
  try {
    const genuine = await verifyTeamsRequest(
      req.headers.get('authorization'),
      activity ?? {},
      String(app.ctx.settings.appId ?? '').trim(),
    );
    if (!genuine) return new Response('Unauthorized', { status: 401 });
    if (app.installation.enabled) await handleTeamsActivity(app, activity);
  } catch (err) {
    log.error({ err: (err as Error).message }, 'teams activity failed');
    return new Response('Error', { status: 500 });
  }
  return new Response(null, { status: 200 });
}
