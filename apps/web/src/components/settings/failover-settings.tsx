'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { BellRing } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { ConnectBlueBubbles } from '@/components/settings/connect-bluebubbles';
import {
  setInboxAlertWebhook,
  testInboxAlertWebhook,
  updateInboxSettings,
} from '@/server/actions/connections';

/**
 * Backup Macs and outage alerts for one inbox.
 *
 * Everything here is optional. A single-Mac inbox sees two small buttons and
 * nothing else; the failover options appear only once there's something to
 * fail over to.
 */
export function FailoverSettings({
  inbox,
  connectionCount,
  hasMultipleNumbers,
  failoverAcrossNumbers,
  hasAlertWebhook,
}: {
  inbox: { id: string; name: string };
  connectionCount: number;
  /** True when the inbox's Macs serve more than one number (or we can't tell). */
  hasMultipleNumbers: boolean;
  failoverAcrossNumbers: boolean;
  hasAlertWebhook: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [across, setAcross] = useState(failoverAcrossNumbers);
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [url, setUrl] = useState('');

  function saveWebhook(next: string) {
    start(async () => {
      const res = await setInboxAlertWebhook(inbox.id, next);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success(next ? 'Outage alerts on' : 'Outage alerts off');
      setUrl('');
      setAlertsOpen(false);
      router.refresh();
    });
  }

  return (
    <div className="space-y-3">
      {connectionCount > 1 && hasMultipleNumbers && (
        <div className="flex items-center justify-between gap-4 rounded-lg border p-4">
          <div>
            <p className="text-sm font-medium">Reply from another number when one is offline</p>
            <p className="text-xs text-muted-foreground">
              This inbox has Macs on different numbers. When a conversation&rsquo;s number is
              offline, send one-to-one replies from another number instead of waiting. The customer
              will see the reply come from that number. Group chats always wait.
            </p>
          </div>
          <Switch
            checked={across}
            disabled={pending}
            onCheckedChange={(v) => {
              setAcross(v);
              start(async () => {
                const res = await updateInboxSettings(inbox.id, { failoverAcrossNumbers: v });
                if (!res.ok) toast.error('Failed to save settings');
                else router.refresh();
              });
            }}
          />
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1">
        <ConnectBlueBubbles addTo={inbox} />
        <Dialog open={alertsOpen} onOpenChange={setAlertsOpen}>
          <DialogTrigger asChild>
            <Button variant="ghost" size="sm">
              <BellRing className="h-3.5 w-3.5" />
              {hasAlertWebhook ? 'Outage alerts: on' : 'Outage alerts'}
            </Button>
          </DialogTrigger>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Outage alerts</DialogTitle>
              <DialogDescription>
                Admins already get an in-app notification when a Mac goes offline or comes back.
                Paste a Slack or Discord incoming-webhook URL to get the same message in a channel.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-1.5 py-1">
              <Label htmlFor={`alert-url-${inbox.id}`} className="text-[12.5px]">
                Webhook URL
              </Label>
              <Input
                id={`alert-url-${inbox.id}`}
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder={
                  hasAlertWebhook
                    ? 'Saved. Paste a new URL to replace it.'
                    : 'https://hooks.slack.com/…'
                }
                autoFocus
              />
            </div>
            <DialogFooter className="gap-2 sm:justify-between">
              <div className="flex gap-2">
                {hasAlertWebhook && (
                  <>
                    <Button
                      variant="ghost"
                      disabled={pending}
                      onClick={() =>
                        start(async () => {
                          const res = await testInboxAlertWebhook(inbox.id);
                          if (res.ok) toast.success('Test alert sent');
                          else toast.error(res.error);
                        })
                      }
                    >
                      Send test
                    </Button>
                    <Button
                      variant="ghost"
                      className="text-destructive hover:text-destructive"
                      disabled={pending}
                      onClick={() => saveWebhook('')}
                    >
                      Turn off
                    </Button>
                  </>
                )}
              </div>
              <Button
                variant="brand"
                loading={pending}
                disabled={!url.trim()}
                onClick={() => saveWebhook(url)}
              >
                Save
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </div>
  );
}
