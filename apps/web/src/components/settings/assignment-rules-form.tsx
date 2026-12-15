'use client';

import { useState, useTransition } from 'react';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import type { AssignmentSettings } from '@comms/core/sla-policy';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { updateAssignmentSettings } from '@/server/actions/admin';

/**
 * Workspace-wide rules for auto-assignment. Which inboxes auto-assign, and by
 * round robin or least busy, stays per inbox under Settings → Inboxes.
 */
export function AssignmentRulesForm({ settings }: { settings: AssignmentSettings }) {
  const [cap, setCap] = useState(settings.maxOpenPerAgent?.toString() ?? '');
  const [reassign, setReassign] = useState(Boolean(settings.reassignOnBreach));
  const [pending, start] = useTransition();

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const res = await updateAssignmentSettings({
            maxOpenPerAgent: cap.trim() ? Number(cap) : undefined,
            reassignOnBreach: reassign,
          });
          if (res.ok) toast.success('Saved');
          else toast.error(res.error);
        });
      }}
    >
      <div className="grid grid-cols-2 items-end gap-3">
        <div className="space-y-2">
          <Label htmlFor="assign-cap">Most open conversations per person</Label>
          <Input
            id="assign-cap"
            type="number"
            min={0}
            value={cap}
            onChange={(e) => setCap(e.target.value)}
            placeholder="No limit"
          />
        </div>
        <p className="text-muted-foreground pb-2 text-xs">
          Someone at their limit is skipped. When everyone is, new conversations wait unassigned.
        </p>
      </div>

      <div className="flex items-center justify-between gap-4">
        <div>
          <label htmlFor="assign-reassign" className="text-sm font-medium">
            Reassign when an SLA is breached
          </label>
          <p className="text-muted-foreground text-xs">
            Hand an overdue conversation to the next free teammate. It stays put when nobody else
            can take it.
          </p>
        </div>
        <Switch id="assign-reassign" checked={reassign} onCheckedChange={setReassign} />
      </div>

      <p className="text-muted-foreground text-xs">
        Teammates who switch off &ldquo;Take new conversations&rdquo; in their Preferences are never
        auto-assigned.
      </p>

      <Button type="submit" disabled={pending}>
        {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
        Save assignment rules
      </Button>
    </form>
  );
}
