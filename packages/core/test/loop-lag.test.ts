import { describe, it, expect, vi } from 'vitest';
import { summarizeLoopLag, startLoopLagMonitor, loopLagSnapshots } from '../src/loop-lag.js';

describe('event-loop lag', () => {
  it('reports lag in milliseconds, net of the sampling interval', () => {
    const h = { percentile: (p: number) => (p === 50 ? 10_400_000 : 65_000_000), max: 822_345_678 };
    expect(summarizeLoopLag('web', h, 60, 2)).toEqual({
      process: 'web',
      windowSeconds: 60,
      p50Ms: 0.4,
      p99Ms: 55,
      maxMs: 812.3,
      slowWindows: 2,
    });
  });

  it('records a window, and notices a blocked loop', async () => {
    startLoopLagMonitor('test', { windowMs: 300, warnMs: 50 });
    startLoopLagMonitor('test', { windowMs: 300, warnMs: 50 }); // second call is a no-op
    // Let the histogram take its first samples before stalling the loop.
    await new Promise((r) => setTimeout(r, 30));
    const until = Date.now() + 120;
    while (Date.now() < until) {
      // Busy-wait: the kind of CPU hog the monitor exists to catch.
    }
    // Wait for the window that saw the stall to close, however slow the
    // machine is, rather than sleeping a fixed time and hoping.
    await vi.waitFor(
      () => {
        const snap = loopLagSnapshots().find((s) => s.process === 'test');
        expect(snap?.slowWindows).toBeGreaterThanOrEqual(1);
      },
      { timeout: 5_000, interval: 20 },
    );
  });
});
