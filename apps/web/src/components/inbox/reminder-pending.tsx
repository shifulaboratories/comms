'use client';

import { useTransition } from 'react';
import { toast } from 'sonner';
import { BellRing } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cancelScheduled } from '@/server/actions/inbox';

/** Under a booking reminder that hasn't gone out: when it will, and a way to stop it. */
export function ReminderPending({
  messageId,
  scheduledFor,
}: {
  messageId: string;
  scheduledFor: string;
}) {
  const [pending, start] = useTransition();
  return (
    <div className="type-caption text-muted-foreground mt-1 flex items-center gap-1.5 px-1">
      <BellRing className="h-3 w-3" />
      <span className="tabular">
        Sends{' '}
        {new Date(scheduledFor).toLocaleString(undefined, {
          weekday: 'short',
          month: 'short',
          day: 'numeric',
          hour: 'numeric',
          minute: '2-digit',
        })}
      </span>
      <Button
        variant="ghost"
        size="xs"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const res = await cancelScheduled(messageId);
            if (res.ok) toast.success('Reminder cancelled');
            else toast.error(res.error);
          })
        }
      >
        Cancel
      </Button>
    </div>
  );
}
