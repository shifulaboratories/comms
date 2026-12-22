import { logger } from '@comms/core';
import { receiveAppWebhook } from '@comms/plugins';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const log = logger.child({ route: 'app-webhook' });

/** Far above any booking or order; a cap so a stranger can't fill memory. */
const MAX_BYTES = 1024 * 1024;

/**
 * Where an installed app's vendor (Calendly, Cal.com, Stripe, Shopify) sends
 * its webhooks. Public by nature: every request is checked against the app's
 * signing secret, and refused the same way whether the signature is wrong or
 * the app doesn't exist.
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ installationId: string }> },
) {
  const { installationId } = await params;
  if (Number(req.headers.get('content-length') ?? 0) > MAX_BYTES) {
    return new Response('Too large', { status: 413 });
  }
  const body = await req.text();
  if (body.length > MAX_BYTES) return new Response('Too large', { status: 413 });
  try {
    const result = await receiveAppWebhook(installationId, {
      headers: Object.fromEntries(req.headers.entries()),
      body,
    });
    if (result === 'refused') return new Response('Unauthorized', { status: 401 });
  } catch (err) {
    // 5xx so the vendor tries again.
    log.error({ err: (err as Error).message, installationId }, 'could not take app webhook');
    return new Response('Try again', { status: 503 });
  }
  return Response.json({ ok: true });
}
