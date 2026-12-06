/**
 * Runs once when the server process starts, before any request is handled.
 *
 * 1. If no APP_SECRET/AUTH_SECRET is provided, we generate and persist one in
 *    the database so the operator never has to set a secret — making
 *    DATABASE_URL and REDIS_URL the only required configuration.
 * 2. In production the web server also starts the background worker (see
 *    server/embedded-worker.ts), so a single service runs all of Comms.
 * 3. Event-loop lag is measured, so slow CPU-bound code shows up in the logs
 *    and /api/health (see @comms/core loop-lag).
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;

  const { startLoopLagMonitor } = await import('@comms/core');
  startLoopLagMonitor('web');

  if (!process.env.APP_SECRET && !process.env.AUTH_SECRET && process.env.DATABASE_URL) {
    try {
      const { ensureAppSecret } = await import('@comms/db');
      process.env.APP_SECRET = await ensureAppSecret();
    } catch (err) {
      console.error('[comms] could not initialize APP_SECRET from the database:', err);
    }
  }

  if (process.env.DATABASE_URL) {
    const { startEmbeddedWorker } = await import('./server/embedded-worker');
    startEmbeddedWorker();
  }
}
