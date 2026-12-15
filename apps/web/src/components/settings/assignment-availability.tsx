'use client';

import { useState, useTransition } from 'react';
import { toast } from 'sonner';
import { Switch } from '@/components/ui/switch';
import { updateNotificationPreferences } from '@/server/actions/profile';

/**
 * "Take new conversations": the one switch a teammate flips before a day
 * off. Only auto-assignment listens to it; anyone can still assign them by
 * hand, because a person asking for you by name should still reach you.
 */
export function AssignmentAvailability({ available }: { available: boolean }) {
  const [on, setOn] = useState(available);
  const [pending, start] = useTransition();

  return (
    <div className="flex items-center justify-between gap-4">
      <div>
        <label htmlFor="available-for-assignment" className="text-sm font-medium">
          Take new conversations
        </label>
        <p className="text-muted-foreground text-xs">
          Off pauses auto-assignment to you. Teammates can still assign you by hand.
        </p>
      </div>
      <Switch
        id="available-for-assignment"
        checked={on}
        disabled={pending}
        onCheckedChange={(v) => {
          setOn(v);
          start(async () => {
            const res = await updateNotificationPreferences({ availableForAssignment: v });
            if (!res.ok) {
              setOn(!v);
              toast.error(res.error);
            }
          });
        }}
      />
    </div>
  );
}
