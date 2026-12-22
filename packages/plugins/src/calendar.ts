import { logger } from '@comms/core';
import type { BusyInterval } from '@comms/plugin-sdk';
import { loadEnabled, recordError } from './store.js';

const log = logger.child({ module: 'plugins.calendar' });

export interface BusyTimes {
  /** Whether any calendar app is installed at all. */
  connected: boolean;
  busy: BusyInterval[];
  /** Set when a calendar couldn't be read, so nobody mistakes "unknown" for "free". */
  error?: string;
}

/** When the team is booked between two times, across every calendar app. */
export async function busyTimes(range: {
  from: string;
  to: string;
  userEmail: string | null;
}): Promise<BusyTimes> {
  const apps = await loadEnabled('calendar');
  const out: BusyTimes = { connected: apps.length > 0, busy: [] };
  await Promise.all(
    apps.map(async (a) => {
      try {
        out.busy.push(...(await a.plugin.busy!(a.ctx, range)));
      } catch (err) {
        out.error = err instanceof Error ? err.message : String(err);
        log.warn({ plugin: a.installation.pluginId, err: out.error }, 'calendar check failed');
        await recordError(a.installation.id, err);
      }
    }),
  );
  return out;
}
