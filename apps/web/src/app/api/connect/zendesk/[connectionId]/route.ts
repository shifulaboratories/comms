import { receiveZendesk } from '@comms/plugins';
import { receiveWebhook } from '@/server/connect-webhook';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Zendesk's webhook, authenticated by the shared secret it sends as X-API-Key. */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ connectionId: string }> },
) {
  const { connectionId } = await params;
  return receiveWebhook(req, (body) =>
    receiveZendesk(connectionId, req.headers.get('x-api-key'), body),
  );
}

/** Zendesk checks that the address exists before it saves the webhook. */
export function HEAD() {
  return new Response(null, { status: 200 });
}
