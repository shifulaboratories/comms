import { logger } from '@comms/core';
import { receiveZendesk } from '@comms/plugins';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const log = logger.child({ route: 'zendesk-webhook' });
const MAX_BODY = 1024 * 1024;

/** Zendesk's webhook, authenticated by the shared secret it sends as X-API-Key. */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ connectionId: string }> },
) {
  const { connectionId } = await params;
  if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY)
    return new Response('Too large', { status: 413 });
  const body = await req.text();
  if (body.length > MAX_BODY) return new Response('Too large', { status: 413 });
  try {
    const ok = await receiveZendesk(connectionId, req.headers.get('x-api-key'), body);
    return ok ? Response.json({ ok: true }) : new Response('Unauthorized', { status: 401 });
  } catch (err) {
    log.error({ err: (err as Error).message }, 'failed to queue a Zendesk event');
    return new Response('Queue error', { status: 503 }); // Zendesk tries again
  }
}

/** Zendesk checks that the address exists before it saves the webhook. */
export function HEAD() {
  return new Response(null, { status: 200 });
}
