import { loadRelayConfig } from './config.js';
import { serveRelay } from './http.js';
import { PgStore } from './pg-store.js';
import { createRelay } from './relay.js';
import { MemoryStore } from './store.js';

function log(level: 'info' | 'warn' | 'error', msg: string, data: Record<string, unknown> = {}) {
  console[level](JSON.stringify({ level, msg, ...data }));
}

async function main() {
  const config = loadRelayConfig(process.env);
  const url = process.env.RELAY_DATABASE_URL || process.env.DATABASE_URL;
  if (!url && process.env.RELAY_MEMORY !== 'true')
    throw new Error('Set RELAY_DATABASE_URL (or RELAY_MEMORY=true to try the relay out).');
  const store = url ? await PgStore.connect(url) : new MemoryStore();
  const relay = createRelay({ config, store, log });

  const server = serveRelay(relay, config);
  const port = Number(process.env.PORT ?? 3100);
  server.listen(port, () =>
    log('info', 'Comms Connect relay started', { port, services: Object.keys(config.apps) }),
  );
  const prune = setInterval(
    () =>
      void relay.prune().catch((err: Error) => log('warn', 'prune failed', { err: err.message })),
    60_000,
  );

  const stop = () => {
    clearInterval(prune);
    server.close(() => {
      void (store instanceof PgStore ? store.close() : Promise.resolve()).then(() =>
        process.exit(0),
      );
    });
    // Long-polling instances would otherwise hold the shutdown for 25 seconds.
    server.closeAllConnections();
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

main().catch((err: Error) => {
  log('error', err.message);
  process.exit(1);
});
