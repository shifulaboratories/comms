'use client';

import { toast } from 'sonner';
import { updateConversation } from '@/server/actions/inbox';
import { knownRow, patchRow } from '@/lib/live-store';
import { undoToast } from '@/lib/undo';

export type TriageChange = {
  status?: 'open' | 'pending' | 'snoozed' | 'closed';
  priority?: 'low' | 'normal' | 'high' | 'urgent';
  assigneeId?: string | null;
  snoozedUntil?: string | null;
};

type Row = { id: string } & Partial<Record<keyof TriageChange, unknown>>;

/**
 * Change a conversation from the keyboard or the palette, instantly.
 *
 * The list row updates on the keypress (it moves, leaves the folder, shows
 * its new assignee) and the server action runs behind it. Failure puts the
 * row back; success offers the same Undo every other action does.
 */
export function triage(id: string, change: TriageChange, label: string) {
  const before = knownRow<Row>(id);
  const previous: TriageChange = {};
  for (const key of Object.keys(change) as (keyof TriageChange)[]) {
    (previous as Record<string, unknown>)[key] = before?.[key] ?? null;
  }
  // The server can't snooze without a time, or un-close to "closed".
  if (previous.status === 'snoozed' && !previous.snoozedUntil) previous.status = 'open';

  patchRow<Row>(id, (r) => ({ ...r, ...change }));
  void updateConversation({ id, ...change }).then((res) => {
    if (!res.ok) {
      patchRow<Row>(id, (r) => ({ ...r, ...previous }));
      toast.error(res.error ?? 'Something went wrong');
      return;
    }
    undoToast(label, () => updateConversation({ id, ...cleanUndo(previous) }), {
      onUndone: () => patchRow<Row>(id, (r) => ({ ...r, ...previous })),
    });
  });
}

/** Undo with only the fields the server accepts back. */
function cleanUndo(previous: TriageChange): TriageChange {
  const out: TriageChange = { ...previous };
  if (out.status === undefined || out.status === null) delete out.status;
  if (out.priority === undefined || out.priority === null) delete out.priority;
  return out;
}
