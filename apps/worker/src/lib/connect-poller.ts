import { getRedis, logger } from '@comms/core';
import { collectOnce, getRelay, RelayError } from '@comms/plugins';

const log = logger.child({ module: 'connect-poller' });

const LEASE_KEY = 'comms:connect:poller';
const LEASE_MS = 60_000;
const WAIT_SECONDS = 25;

const OWNED = `if redis.call('get', KEYS[1]) == ARGV[1] then`;
const RENEW_LUA = `${OWNED} return redis.call('pexpire', KEYS[1], ARGV[2]) else return 0 end`;
const RELEASE_LUA = `${OWNED} return redis.call('del', KEYS[1]) else return 0 end`;

/**
 * Collects this Comms's events from the relay by asking for them, so it works
 * from behind any router. One replica polls at a time. Turning Comms Connect
 * on or off takes effect within a tick, without a restart.
 */
export class ConnectPoller {
  private running: Promise<void> | null = null;
  private readonly stopping = new AbortController();

  async tick(): Promise<void> {
    if (this.running || this.stopping.signal.aborted || !(await getRelay())) return;
    const token = `${process.pid}-${Date.now()}-${Math.random()}`;
    if (!(await getRedis().set(LEASE_KEY, token, 'PX', LEASE_MS, 'NX'))) return;
    this.running = this.loop(token)
      .catch((err) => log.error({ err: (err as Error).message }, 'poller crashed'))
      .finally(async () => {
        this.running = null;
        await getRedis()
          .eval(RELEASE_LUA, 1, LEASE_KEY, token)
          .catch(() => {});
      });
  }

  private async loop(token: string): Promise<void> {
    const { signal } = this.stopping;
    let backoff = 2000;
    while (!signal.aborted) {
      if (!(await getRedis().eval(RENEW_LUA, 1, LEASE_KEY, token, String(LEASE_MS)))) return;
      const relay = await getRelay(); // re-read: it may have been turned off or moved
      if (!relay) return;
      try {
        await collectOnce(relay, WAIT_SECONDS, signal);
        backoff = 2000;
      } catch (err) {
        if (signal.aborted) return;
        // The relay forgot us (its database was reset). Asking faster won't help.
        if (err instanceof RelayError && err.status === 401) backoff = 30_000;
        log.warn({ err: (err as Error).message, backoff }, 'could not collect from the relay');
        await new Promise<void>((r) => {
          const t = setTimeout(r, backoff);
          signal.addEventListener('abort', () => (clearTimeout(t), r()), { once: true });
        });
        backoff = Math.min(backoff * 2, 30_000);
      }
    }
  }

  async stop(): Promise<void> {
    this.stopping.abort();
    await this.running;
  }
}
