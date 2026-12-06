import { monitorEventLoopDelay, type IntervalHistogram } from 'node:perf_hooks';
import { logger } from './logger.js';

/**
 * Event-loop lag: how long this process was too busy to start the next piece
 * of work (a request, a job, a live update). Comms is I/O-bound, so this
 * should stay in single-digit milliseconds. When it doesn't, some code is
 * hogging the CPU, and that code is the candidate for a native (Rust) module.
 * This is the measurement that decides it, instead of guessing.
 *
 * Every window (a minute by default) it logs a warning if the worst stall
 * passed the threshold, and keeps the last window's numbers for /api/health.
 */
export type LoopLagSnapshot = {
  /** Which process: web or worker. */
  process: string;
  windowSeconds: number;
  p50Ms: number;
  p99Ms: number;
  maxMs: number;
  /** Windows since start whose worst stall passed the threshold. */
  slowWindows: number;
};

const DEFAULT_WINDOW_MS = 60_000;
const DEFAULT_WARN_MS = 200;

type Monitor = { histogram: IntervalHistogram; last: LoopLagSnapshot | null };

// Kept on globalThis: Next.js can load this module more than once in one
// process (instrumentation and route bundles), and they must share monitors.
const STORE = Symbol.for('comms.loopLag');
const monitors: Map<string, Monitor> = ((globalThis as Record<symbol, unknown>)[STORE] ??= new Map<
  string,
  Monitor
>()) as Map<string, Monitor>;

/** Sampling interval. The histogram's readings include it, so it is subtracted. */
const RESOLUTION_MS = 10;

const lagMs = (ns: number) => Math.max(0, Math.round((ns / 1e6 - RESOLUTION_MS) * 10) / 10);

export function summarizeLoopLag(
  name: string,
  h: Pick<IntervalHistogram, 'percentile' | 'max'>,
  windowSeconds: number,
  slowWindows: number,
): LoopLagSnapshot {
  return {
    process: name,
    windowSeconds,
    p50Ms: lagMs(h.percentile(50)),
    p99Ms: lagMs(h.percentile(99)),
    maxMs: lagMs(h.max),
    slowWindows,
  };
}

/** Start measuring this process. Calling it again with the same name does nothing. */
export function startLoopLagMonitor(
  name: string,
  opts: { windowMs?: number; warnMs?: number } = {},
): void {
  if (monitors.has(name)) return;
  const windowMs = opts.windowMs ?? DEFAULT_WINDOW_MS;
  const warnMs = opts.warnMs ?? Number(process.env.COMMS_LOOP_LAG_WARN_MS ?? DEFAULT_WARN_MS);
  const histogram = monitorEventLoopDelay({ resolution: RESOLUTION_MS });
  histogram.enable();
  const entry: Monitor = { histogram, last: null };
  monitors.set(name, entry);
  const log = logger.child({ module: 'loop-lag', process: name });
  let slowWindows = 0;

  const timer = setInterval(() => {
    const slow = lagMs(histogram.max) >= warnMs;
    if (slow) slowWindows++;
    entry.last = summarizeLoopLag(name, histogram, windowMs / 1000, slowWindows);
    if (slow) {
      log.warn(
        entry.last,
        'event loop stalled: CPU-heavy code blocked requests and jobs. Worth profiling.',
      );
    }
    histogram.reset();
  }, windowMs);
  timer.unref();
}

/** The last full window for each monitored process in this one. */
export function loopLagSnapshots(): LoopLagSnapshot[] {
  return [...monitors.values()].flatMap((m) => (m.last ? [m.last] : []));
}
