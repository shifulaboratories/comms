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
 * 4. If the Slack app uses Socket Mode, its connection is opened here.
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
    // Bucket, sign-in, transcription and embeddings saved in Settings → Admin.
    // Kept fresh so a change saved by another replica applies here too.
    const { refreshStoredSettings } = await import('./server/stored-settings');
    const refresh = () =>
      refreshStoredSettings().catch((err) =>
        console.error('[comms] could not load saved settings:', (err as Error).message),
      );
    await refresh();
    setInterval(refresh, 15_000).unref();
  }

  if (process.env.DATABASE_URL) {
    const { startEmbeddedWorker } = await import('./server/embedded-worker');
    startEmbeddedWorker();

    // Slack's Socket Mode connection. Idle unless the Slack app is installed
    // with an app-level token.
    const { startSlackSocket } = await import('./server/chat/slack-socket');
    startSlackSocket();
  }
}
