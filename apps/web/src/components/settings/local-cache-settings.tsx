'use client';

import { useState, useTransition } from 'react';
import { toast } from 'sonner';
import { HardDrive } from 'lucide-react';
import { Switch } from '@/components/ui/switch';
import { setLocalCache } from '@/server/actions/features';

/**
 * The one switch for the browsers' local copy. On by default, because it is
 * what makes Comms open instantly; off for workspaces that would rather no
 * customer messages sit on teammates' laptops.
 */
export function LocalCacheSettings({ enabled }: { enabled: boolean }) {
  const [on, setOn] = useState(enabled);
  const [pending, start] = useTransition();

  function toggle(next: boolean) {
    setOn(next);
    start(async () => {
      const res = await setLocalCache(next);
      if (!res.ok) {
        setOn(!next);
        toast.error(res.error);
      }
    });
  }

  return (
    <div className="flex items-center justify-between gap-4">
      <div className="flex min-w-0 items-start gap-2.5">
        <HardDrive className="text-muted-foreground mt-0.5 h-4 w-4 shrink-0" />
        <div className="min-w-0">
          <p className="text-sm font-medium">Keep a local copy in each browser</p>
          <p className="text-muted-foreground text-xs">
            Recent conversations (the latest messages of the last 50 threads each person opened) are
            kept in their browser, so Comms opens instantly and stays readable when the connection
            drops. Cleared on sign-out. Turning this off deletes every copy the next time each
            person loads Comms.
          </p>
        </div>
      </div>
      <Switch
        checked={on}
        disabled={pending}
        onCheckedChange={toggle}
        aria-label="Keep a local copy in each browser"
      />
    </div>
  );
}
