'use client';

import { useTransition } from 'react';
import { toast } from 'sonner';
import { Bot } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { clockTime } from '@/lib/format';
import { cancelAutopilotSend, sendAutopilotNow } from '@/server/actions/autopilot';

/**
 * Under a scheduled autopilot reply: when it will go, and the two ways a
 * person can step in. It is also dropped on its own if anyone writes first.
 */
export function AutopilotPending({
  messageId,
  scheduledFor,
}: {
  messageId: string;
  scheduledFor: string;
}) {
  const [pending, start] = useTransition();
  const run = (
    fn: (id: string) => Promise<{ ok: true } | { ok: false; error: string }>,
    done: string,
  ) =>
    start(async () => {
      const res = await fn(messageId);
      if (res.ok) toast.success(done);
      else toast.error(res.error);
    });

  return (
    <div className="type-caption text-muted-foreground mt-1 flex items-center gap-1.5 px-1">
      <Bot className="h-3 w-3" />
      <span>
        Autopilot sends at <span className="tabular">{clockTime(scheduledFor)}</span>
      </span>
      <Button
        variant="ghost"
        size="xs"
        disabled={pending}
        onClick={() => run(sendAutopilotNow, 'Sending now')}
      >
        Send now
      </Button>
      <Button
        variant="ghost"
        size="xs"
        disabled={pending}
        onClick={() => run(cancelAutopilotSend, 'Autopilot reply cancelled')}
      >
        Cancel
      </Button>
    </div>
  );
}
