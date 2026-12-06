import { loopLagSnapshots } from '@comms/core';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Lightweight liveness probe for Railway healthchecks. `loop` is the web
 * process's event-loop lag over the last minute (empty for the first minute).
 */
export function GET() {
  return Response.json({
    status: 'ok',
    service: 'comms-web',
    ts: Date.now(),
    loop: loopLagSnapshots(),
  });
}
