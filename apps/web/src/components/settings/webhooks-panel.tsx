'use client';

import { useState, useTransition } from 'react';
import { toast } from 'sonner';
import { Check, Copy, Loader2, Plus, Send, Trash2 } from 'lucide-react';
import { formatDistanceToNow } from 'date-fns';
import { COMMS_EVENT_TYPES } from '@comms/plugin-sdk';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import {
  createWebhook,
  deleteWebhook,
  listWebhooks,
  rotateWebhook,
  testWebhook,
  updateWebhook,
} from '@/server/actions/apps';
import type { WebhookEndpointView } from '@comms/plugins';
import { cn } from '@/lib/utils';

const EVENT_HELP: Record<string, string> = {
  'message.received': 'A customer sent a message',
  'message.sent': 'A teammate (or the API) sent a reply',
  'conversation.created': 'A new conversation started',
  'conversation.updated': 'Status, priority, assignee or tags changed',
  'conversation.closed': 'A conversation was closed',
};

function SecretBox({ secret, onDone }: { secret: string; onDone: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="border-warning/30 bg-warning-muted/40 space-y-2 rounded-lg border p-3">
      <p className="text-[13px] font-medium">
        Signing secret — copy it now, it won&apos;t be shown again
      </p>
      <div className="flex gap-2">
        <code className="bg-surface min-w-0 flex-1 truncate rounded-md border px-2 py-1.5 font-mono text-[12px]">
          {secret}
        </code>
        <Button
          size="sm"
          variant="outline"
          onClick={async () => {
            await navigator.clipboard.writeText(secret);
            setCopied(true);
          }}
        >
          {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
        </Button>
      </div>
      <p className="text-muted-foreground text-[11.5px]">
        Verify each delivery&apos;s <code>Comms-Signature</code> header with{' '}
        <code>verifySignature()</code> from <code>@comms/plugin-sdk</code>, or compute HMAC-SHA256
        of <code>&lt;t&gt;.&lt;body&gt;</code> yourself.
      </p>
      <Button size="xs" variant="ghost" onClick={onDone}>
        Done
      </Button>
    </div>
  );
}

/**
 * Outbound webhooks: Comms POSTs signed JSON to your URL when things happen.
 * Optional — with no endpoint configured nothing is queued or sent.
 */
export function WebhooksPanel({ initial }: { initial: WebhookEndpointView[] }) {
  const [endpoints, setEndpoints] = useState(initial);
  const [url, setUrl] = useState('');
  const [events, setEvents] = useState<string[]>(['*']);
  const [secret, setSecret] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [pending, start] = useTransition();

  const refresh = async () => setEndpoints(await listWebhooks());

  function toggleEvent(e: string) {
    setEvents((cur) => {
      if (e === '*') return cur.includes('*') ? [] : ['*'];
      const base = cur.filter((x) => x !== '*');
      return base.includes(e) ? base.filter((x) => x !== e) : [...base, e];
    });
  }

  return (
    <div className="space-y-4">
      {secret && <SecretBox secret={secret} onDone={() => setSecret(null)} />}

      {endpoints.length === 0 && !adding && (
        <p className="text-muted-foreground text-[12.5px]">
          No endpoints. Nothing is sent until you add one.
        </p>
      )}

      <div className="space-y-2">
        {endpoints.map((e) => (
          <div key={e.id} className="space-y-1.5 rounded-lg border px-3 py-2.5">
            <div className="flex items-center gap-2">
              <code className="min-w-0 flex-1 truncate font-mono text-[12.5px]">{e.url}</code>
              <Switch
                checked={e.enabled}
                aria-label="Enabled"
                onCheckedChange={(v) =>
                  start(async () => {
                    const r = await updateWebhook(e.id, { enabled: v });
                    if (!r.ok) toast.error(r.error);
                    await refresh();
                  })
                }
              />
            </div>
            <p className="text-muted-foreground text-[11.5px]">
              {e.source && (
                <span className="bg-secondary text-foreground mr-1.5 rounded px-1.5 py-px text-[10.5px] font-medium">
                  {{ zapier: 'Zapier', make: 'Make', n8n: 'n8n' }[e.source] ?? 'API'}
                </span>
              )}
              {e.events.includes('*') ? 'All events' : e.events.join(', ')}
              {e.lastDeliveryAt &&
                ` · last delivery ${formatDistanceToNow(new Date(e.lastDeliveryAt), { addSuffix: true })} (${e.lastStatus ?? 'no response'})`}
            </p>
            {e.disabledReason && (
              <p className="text-destructive text-[11.5px]">{e.disabledReason}</p>
            )}
            <div className="flex flex-wrap gap-1.5">
              <Button
                size="xs"
                variant="outline"
                disabled={pending}
                onClick={() =>
                  start(async () => {
                    const r = await testWebhook(e.id);
                    if (r.ok) toast.success(`Delivered (HTTP ${r.status}).`);
                    else toast.error(`Test failed: ${r.error}`);
                    await refresh();
                  })
                }
              >
                <Send className="mr-1 h-3 w-3" /> Send test
              </Button>
              <Button
                size="xs"
                variant="ghost"
                disabled={pending}
                onClick={() =>
                  start(async () => {
                    if (!confirm('Rotate the secret? The old one stops working immediately.'))
                      return;
                    const r = await rotateWebhook(e.id);
                    if (r.ok) setSecret(r.secret);
                    else toast.error(r.error);
                  })
                }
              >
                Rotate secret
              </Button>
              <Button
                size="xs"
                variant="ghost"
                className="text-destructive"
                disabled={pending}
                onClick={() =>
                  start(async () => {
                    if (!confirm('Delete this endpoint?')) return;
                    const r = await deleteWebhook(e.id);
                    if (!r.ok) toast.error(r.error);
                    await refresh();
                  })
                }
              >
                <Trash2 className="mr-1 h-3 w-3" /> Delete
              </Button>
            </div>
          </div>
        ))}
      </div>

      {adding ? (
        <form
          className="space-y-3 rounded-lg border p-3"
          onSubmit={(ev) => {
            ev.preventDefault();
            start(async () => {
              const r = await createWebhook({ url, events });
              if (!r.ok) return void toast.error(r.error);
              setSecret(r.secret);
              setUrl('');
              setEvents(['*']);
              setAdding(false);
              await refresh();
            });
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="wh-url">Endpoint URL</Label>
            <Input
              id="wh-url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://example.com/hooks/comms"
            />
          </div>
          <div className="space-y-1.5">
            <Label>Events</Label>
            <div className="flex flex-wrap gap-1.5">
              {['*', ...COMMS_EVENT_TYPES].map((e) => {
                const on = events.includes(e);
                return (
                  <button
                    key={e}
                    type="button"
                    title={EVENT_HELP[e]}
                    onClick={() => toggleEvent(e)}
                    className={cn(
                      'rounded-md border px-2 py-1 font-mono text-[11.5px]',
                      on ? 'border-brand bg-brand-muted text-brand' : 'text-muted-foreground',
                    )}
                  >
                    {e === '*' ? 'all events' : e}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={pending || !url.trim()}>
              {pending && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              Add endpoint
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setAdding(false)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
          <Plus className="mr-1 h-3.5 w-3.5" /> Add endpoint
        </Button>
      )}
    </div>
  );
}
