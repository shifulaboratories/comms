import { receiveGoHighLevel } from '@comms/plugins';
import { receiveWebhook } from '@/server/connect-webhook';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Messages to send from GoHighLevel, signed with their key. Named "hl" because
 * their marketplace rejects addresses that carry its brand names.
 */
export function POST(req: Request) {
  const keys = (process.env.GOHIGHLEVEL_WEBHOOK_KEYS ?? '').split(/[\s,]+/).filter(Boolean);
  return receiveWebhook(req, (body) =>
    receiveGoHighLevel(body, req.headers.get('x-ghl-signature'), keys.length ? keys : undefined),
  );
}
