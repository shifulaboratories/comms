import 'server-only';
import { logger } from '@comms/core';

const log = logger.child({ route: 'connect-webhook' });
const MAX_BODY = 1024 * 1024;

/** Hand a vendor's webhook to `accept`, which says whether it is really theirs. */
export async function receiveWebhook(
  req: Request,
  accept: (body: string) => Promise<boolean>,
): Promise<Response> {
  if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY)
    return new Response('Too large', { status: 413 });
  const body = await req.text();
  if (body.length > MAX_BODY) return new Response('Too large', { status: 413 });
  try {
    return (await accept(body))
      ? Response.json({ ok: true })
      : new Response('Unauthorized', { status: 401 });
  } catch (err) {
    log.error({ err: (err as Error).message }, 'failed to queue a webhook');
    return new Response('Queue error', { status: 503 }); // they try again
  }
}
