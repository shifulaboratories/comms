import { loopLagSnapshots } from '@comms/core';
import { COMMS_VERSION, MIN_DESKTOP_VERSION } from '@comms/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Lightweight liveness probe for Railway healthchecks. `loop` is the web
 * process's event-loop lag over the last minute (empty for the first minute).
 *
 * `version` and `minDesktopVersion` are how Comms Desktop and this server
 * check each other: a team app older than `minDesktopVersion` asks to be
 * updated, and a team app that needs a newer server says so, instead of
 * either one half working. Keep these fields: old team apps read them.
 */
export function GET() {
  return Response.json({
    status: 'ok',
    service: 'comms-web',
    version: COMMS_VERSION,
    minDesktopVersion: MIN_DESKTOP_VERSION,
    ts: Date.now(),
    loop: loopLagSnapshots(),
  });
}
