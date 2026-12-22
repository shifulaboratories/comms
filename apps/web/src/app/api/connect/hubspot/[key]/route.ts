import { receiveHubSpot } from '@comms/plugins';
import { receiveWebhook } from '@/server/connect-webhook';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Replies written in HubSpot's inbox. Only HubSpot was given this address. */
export async function POST(req: Request, { params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  return receiveWebhook(req, (body) => receiveHubSpot(key, body));
}
