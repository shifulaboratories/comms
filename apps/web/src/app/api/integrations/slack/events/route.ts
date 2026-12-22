import { logger } from '@comms/core';
import { getLoadedByPluginId, verifySlackRequest } from '@comms/plugins';
import { handleSlackEvent, handleSlackInteraction } from '@/server/chat/slack';
import { socketSecret } from '@/server/chat/socket-secret';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const log = logger.child({ route: 'slack-events' });

/**
 * Slack's Events API and interactivity requests, on one URL. The Socket Mode
 * connection (server/chat/slack-socket.ts) posts what it receives here too.
 */
export async function POST(req: Request) {
  const raw = await req.text();
  const isForm = req.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded');
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(isForm ? (new URLSearchParams(raw).get('payload') ?? '') : raw);
  } catch {
    return new Response('Bad Request', { status: 400 });
  }

  // Slack checks the address while the app is being created, before anyone can
  // have pasted its signing secret here. Echoing its random string gives
  // nothing away.
  if (body.type === 'url_verification' && typeof body.challenge === 'string') {
    return Response.json({ challenge: body.challenge });
  }

  const app = await getLoadedByPluginId('slack');
  const signed = verifySlackRequest(
    [String(app?.ctx.settings.signingSecret ?? ''), socketSecret()],
    {
      timestamp: req.headers.get('x-slack-request-timestamp'),
      signature: req.headers.get('x-slack-signature'),
    },
    raw,
  );
  if (!app || !signed) return new Response('Unauthorized', { status: 401 });
  if (!app.installation.enabled) return new Response(null, { status: 200 });

  try {
    if (body.type === 'event_callback') await handleSlackEvent(app, body);
    else if (body.type === 'block_actions') await handleSlackInteraction(app, body);
  } catch (err) {
    log.error({ err: (err as Error).message }, 'slack event failed');
    // Slack delivers events again after an error.
    return new Response('Error', { status: 500 });
  }
  return new Response(null, { status: 200 });
}
