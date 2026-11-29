import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

/**
 * Single-process mode: the web server starts the background worker itself, so
 * one service (one Railway service, one container, one `pnpm start` on a Mac
 * Mini) runs all of Comms.
 *
 * The worker runs as a child process rather than inside Next's bundle. It
 * keeps the worker's code and crash behaviour exactly as when it runs on its
 * own, and a worker crash never takes the web server down with it: it is
 * restarted with a backoff instead.
 *
 * `COMMS_WORKER` picks the mode:
 *   - unset / `embedded`: start it here (production only; `pnpm dev` already
 *     runs the worker next to the web app)
 *   - `separate` / `off`: a separate worker service handles the queues
 *
 * Running a separate worker as well is harmless: BullMQ shares jobs between
 * workers and the minute sweep takes a Redis lock, so existing two-service
 * deployments keep working unchanged.
 */
export function workerMode(env: NodeJS.ProcessEnv = process.env): 'embedded' | 'separate' {
  const v = (env.COMMS_WORKER ?? '').trim().toLowerCase();
  if (['separate', 'off', 'false', '0', 'no', 'none'].includes(v)) return 'separate';
  if (['embedded', 'on', 'true', '1', 'yes'].includes(v)) return 'embedded';
  return env.NODE_ENV === 'production' ? 'embedded' : 'separate';
}

/** Where the built worker lives, from either the repo root or apps/web. */
export function findWorkerEntry(cwd = process.cwd()): string | null {
  const candidates = [
    path.resolve(cwd, '../worker/dist/index.js'),
    path.resolve(cwd, 'apps/worker/dist/index.js'),
    path.resolve(cwd, '../../apps/worker/dist/index.js'),
  ];
  return candidates.find((p) => existsSync(p)) ?? null;
}

/** Restart delay after the nth consecutive quick crash: 1s, 2s, 4s … capped at 60s. */
export function backoffMs(attempt: number): number {
  return Math.min(60_000, 1000 * 2 ** Math.max(0, attempt));
}

let child: ChildProcess | null = null;
let stopping = false;

export function startEmbeddedWorker(): void {
  if (child || workerMode() !== 'embedded') return;
  const entry = findWorkerEntry();
  if (!entry) {
    console.warn(
      '[comms] embedded worker not started: apps/worker/dist/index.js is missing (run `pnpm build`). ' +
        'Messages will not flow until a worker runs.',
    );
    return;
  }

  let attempt = 0;
  const launch = () => {
    const startedAt = Date.now();
    const proc = spawn(process.execPath, [entry], {
      // The worker reads the same env as the web app, including the APP_SECRET
      // instrumentation may have just provisioned from the database.
      env: { ...process.env, COMMS_EMBEDDED: '1' },
      // The IPC channel is only a lifeline: the worker exits when it closes,
      // so a web server killed with -9 never leaves an orphan worker behind.
      stdio: ['inherit', 'inherit', 'inherit', 'ipc'],
    });
    child = proc;
    console.log(`[comms] background worker started (pid ${proc.pid})`);
    proc.on('exit', (code, signal) => {
      child = null;
      if (stopping) return;
      // A worker that ran for a while before dying starts the backoff over.
      attempt = Date.now() - startedAt > 60_000 ? 0 : attempt + 1;
      const wait = backoffMs(attempt);
      console.error(
        `[comms] background worker exited (${signal ?? code}); restarting in ${Math.round(wait / 1000)}s`,
      );
      setTimeout(launch, wait).unref();
    });
  };
  launch();

  const stop = (signal: NodeJS.Signals) => {
    stopping = true;
    child?.kill(signal);
  };
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.once(signal, () => {
      stop(signal);
      // Listening for a signal replaces Node's default exit. If nothing else
      // (Next's own shutdown) is listening, exit as Node would have.
      if (process.listenerCount(signal) === 0) process.exit(0);
    });
  }
  process.once('exit', () => stop('SIGTERM'));
}
