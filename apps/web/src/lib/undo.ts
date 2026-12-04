'use client';

import { toast } from 'sonner';

/**
 * The one undo toast.
 *
 * Every mutating action in the app shows the same shape: what happened, an
 * Undo button, a few seconds of grace. Consistency is the entire feature —
 * once Undo is always there, people stop double-checking before they act,
 * which is where the speed actually comes from.
 *
 * The inverse runs as a normal server action. Nothing is deferred or staged:
 * the action already happened, and Undo is simply the opposite action with
 * the previous values, which the optimistic UI already had in hand.
 */
export function undoToast(
  message: string,
  undo: () => Promise<{ ok: boolean; error?: string }>,
  opts?: {
    description?: string;
    /** Called after a successful undo (refresh routers, restore local state). */
    onUndone?: () => void;
    durationMs?: number;
  },
) {
  const duration = opts?.durationMs ?? 6000;
  let done = false;
  const run = () => {
    if (done) return;
    done = true;
    if (last?.run === run) last = null;
    void (async () => {
      const res = await undo();
      if (res.ok) {
        toast.success('Undone');
        opts?.onUndone?.();
      } else {
        toast.error(res.error ?? 'Could not undo');
      }
    })();
  };
  const id = toast(message, {
    description: opts?.description,
    duration,
    action: { label: 'Undo', onClick: run },
  });
  last = { run, toastId: id, until: Date.now() + duration };
}

/** The most recent Undo still on offer, for the `z` shortcut. */
let last: { run: () => void; toastId: string | number; until: number } | null = null;

/**
 * Undo the latest action, the same as pressing its toast's button — and only
 * while that toast is still up, so `z` can never reach back further than the
 * screen says it can.
 */
export function undoLast(): boolean {
  if (!last || Date.now() > last.until) {
    last = null;
    toast('Nothing to undo');
    return false;
  }
  const { run, toastId } = last;
  toast.dismiss(toastId);
  run();
  return true;
}
