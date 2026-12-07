'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Laptop, PartyPopper } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { connectLocalBlueBubbles } from '@/server/actions/connections';

/**
 * Shown instead of the six-step wizard when the Comms Mac app has already found
 * BlueBubbles on this Mac. Everything the wizard asks for is known, so this is
 * one button. The wizard stays one click away for a BlueBubbles on another Mac.
 */
export function LocalBlueBubblesCard({
  serverUrl,
  connected = false,
}: {
  serverUrl: string;
  /** Already connected: show the finished state (also what a refresh lands on). */
  connected?: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [name, setName] = useState('iMessage');
  const [done, setDone] = useState(false);

  function connect() {
    start(async () => {
      const res = await connectLocalBlueBubbles({ name });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      setDone(true);
      toast.success('Connected! Your messages are on their way in.');
      router.refresh();
    });
  }

  if (done || connected) {
    return (
      <div className="border-border-strong bg-surface space-y-3 rounded-xl border p-4 text-[13.5px] leading-relaxed shadow-sm">
        <div className="flex items-center gap-2 font-semibold">
          <PartyPopper className="h-4 w-4" />
          You&apos;re live
        </div>
        <p>
          Your recent conversations are being pulled in and will appear in the inbox within a minute
          or two. Keep this Mac on; the Comms menu bar app keeps it awake for you.
        </p>
        <Button asChild>
          <a href="/inbox">Go to my inbox</a>
        </Button>
      </div>
    );
  }

  return (
    <div className="border-border-strong bg-surface space-y-4 rounded-xl border p-4 text-[13.5px] leading-relaxed shadow-sm">
      <div className="flex items-start gap-3">
        <span className="bg-primary text-primary-foreground grid h-8 w-8 shrink-0 place-items-center rounded-full">
          <Laptop className="h-4 w-4" />
        </span>
        <div>
          <p className="font-semibold">BlueBubbles is ready on this Mac</p>
          <p className="text-muted-foreground">
            The Comms app found it at <span className="font-mono text-[12px]">{serverUrl}</span> and
            already has its password. Name this number and connect.
          </p>
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="local-bb-name">Name</Label>
        <Input
          id="local-bb-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Support line"
          className="max-w-xs"
        />
      </div>
      <Button onClick={connect} loading={pending}>
        Connect iMessage
      </Button>
    </div>
  );
}
