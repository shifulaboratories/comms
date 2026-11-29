'use client';

import { useEffect, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  cancelCampaign,
  createCampaign,
  listUnaskedContacts,
  previewAudience,
  previewMessage,
  requestOptIn,
  setConsent,
  type CampaignRow,
  type SubscriberRow,
} from '@/server/actions/campaigns';

const SOURCE_LABELS: Record<string, string> = {
  keyword: 'Texted JOIN',
  double_opt_in: 'Replied YES',
  manual: 'Recorded by a teammate',
  stop: 'Replied STOP',
};

const when = (d: Date | string | null) =>
  d
    ? new Date(d).toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      })
    : '—';

export function CampaignsView({
  campaigns,
  subscribers,
  inboxes,
  tags,
}: {
  campaigns: CampaignRow[];
  subscribers: SubscriberRow[];
  inboxes: { id: string; name: string }[];
  tags: { id: string; name: string }[];
}) {
  const subscribed = subscribers.filter((s) => s.status === 'subscribed').length;
  return (
    <Tabs defaultValue="campaigns">
      <TabsList>
        <TabsTrigger value="campaigns">Campaigns</TabsTrigger>
        <TabsTrigger value="subscribers">Subscribers ({subscribed})</TabsTrigger>
      </TabsList>
      <TabsContent value="campaigns" className="space-y-4 pt-3">
        <NewCampaign inboxes={inboxes} tags={tags} />
        <CampaignList campaigns={campaigns} />
      </TabsContent>
      <TabsContent value="subscribers" className="space-y-4 pt-3">
        <AddSubscriber />
        <SubscriberList subscribers={subscribers} />
      </TabsContent>
    </Tabs>
  );
}

function NewCampaign({
  inboxes,
  tags,
}: {
  inboxes: { id: string; name: string }[];
  tags: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [inboxId, setInboxId] = useState(inboxes[0]?.id ?? '');
  const [body, setBody] = useState('Hi {{first_name}}, ');
  const [optOut, setOptOut] = useState(true);
  const [tagIds, setTagIds] = useState<string[]>([]);
  const [schedule, setSchedule] = useState('');
  const [audience, setAudience] = useState<number | null>(null);
  const [preview, setPreview] = useState('');

  useEffect(() => {
    if (!open) return;
    void previewAudience(tagIds)
      .then((r) => setAudience(r.count))
      .catch(() => setAudience(null));
  }, [open, tagIds]);

  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => {
      void previewMessage({ body, includeOptOutText: optOut })
        .then((r) => setPreview(r.text))
        .catch(() => {});
    }, 300);
    return () => clearTimeout(t);
  }, [open, body, optOut]);

  if (!open) {
    return (
      <Button onClick={() => setOpen(true)} disabled={!inboxes.length}>
        New campaign
      </Button>
    );
  }

  function submit() {
    start(async () => {
      const res = await createCampaign({
        name,
        inboxId,
        body,
        includeOptOutText: optOut,
        audienceTagIds: tagIds,
        scheduledFor: schedule ? new Date(schedule).toISOString() : null,
      });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success(schedule ? 'Campaign scheduled' : 'Campaign is sending');
      setOpen(false);
      setName('');
      setBody('Hi {{first_name}}, ');
      router.refresh();
    });
  }

  return (
    <div className="space-y-3 rounded-lg border p-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor="c-name">Name (only your team sees it)</Label>
          <Input
            id="c-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="December promo"
          />
        </div>
        <div className="space-y-1">
          <Label>Send from</Label>
          <Select value={inboxId} onValueChange={setInboxId}>
            <SelectTrigger>
              <SelectValue placeholder="Pick a number" />
            </SelectTrigger>
            <SelectContent>
              {inboxes.map((i) => (
                <SelectItem key={i.id} value={i.id}>
                  {i.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="space-y-1">
        <Label htmlFor="c-body">Message</Label>
        <Textarea id="c-body" rows={4} value={body} onChange={(e) => setBody(e.target.value)} />
        <p className="text-muted-foreground text-xs">
          Use {'{{first_name}}'}, {'{{name}}'} or {'{{org}}'}. {body.length} characters.
        </p>
      </div>

      {tags.length > 0 && (
        <div className="space-y-1">
          <Label>Audience</Label>
          <div className="flex flex-wrap gap-1.5">
            <Button
              type="button"
              size="xs"
              variant={tagIds.length ? 'outline' : 'secondary'}
              onClick={() => setTagIds([])}
            >
              All subscribers
            </Button>
            {tags.map((t) => {
              const on = tagIds.includes(t.id);
              return (
                <Button
                  key={t.id}
                  type="button"
                  size="xs"
                  variant={on ? 'secondary' : 'outline'}
                  onClick={() =>
                    setTagIds((ids) => (on ? ids.filter((x) => x !== t.id) : [...ids, t.id]))
                  }
                >
                  {t.name}
                </Button>
              );
            })}
          </div>
          <p className="text-muted-foreground text-xs">
            Picking tags narrows it to subscribers with a conversation carrying any of them.
          </p>
        </div>
      )}

      <div className="flex items-center justify-between gap-4">
        <div>
          <p className="text-sm font-medium">Add “Reply STOP to opt out.”</p>
          <p className="text-muted-foreground text-xs">Strongly recommended; carriers expect it.</p>
        </div>
        <Switch checked={optOut} onCheckedChange={setOptOut} aria-label="Add opt-out line" />
      </div>

      <div className="space-y-1">
        <Label htmlFor="c-when">Send at (optional)</Label>
        <Input
          id="c-when"
          type="datetime-local"
          value={schedule}
          onChange={(e) => setSchedule(e.target.value)}
          className="max-w-xs"
        />
      </div>

      {preview && (
        <div className="bg-muted whitespace-pre-wrap rounded-md p-3 text-sm">
          <p className="text-muted-foreground mb-1 text-xs">Preview</p>
          {preview}
        </div>
      )}

      <div className="flex items-center gap-2">
        <Button onClick={submit} disabled={pending || !audience}>
          {schedule ? 'Schedule' : 'Send'} to {audience ?? '…'}{' '}
          {audience === 1 ? 'person' : 'people'}
        </Button>
        <Button variant="ghost" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

function CampaignList({ campaigns }: { campaigns: CampaignRow[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  if (!campaigns.length) {
    return <p className="text-muted-foreground text-sm">No campaigns yet.</p>;
  }
  return (
    <div className="divide-y rounded-lg border">
      {campaigns.map((c) => (
        <div key={c.id} className="space-y-1.5 p-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2">
              <p className="truncate font-medium">{c.name}</p>
              <Badge variant="secondary">{c.status}</Badge>
            </div>
            {(c.status === 'scheduled' || c.status === 'sending' || c.status === 'sent') &&
              c.stats.delivered < c.stats.queued && (
                <Button
                  size="xs"
                  variant="outline"
                  disabled={pending}
                  onClick={() =>
                    start(async () => {
                      const res = await cancelCampaign(c.id);
                      if (res.ok) toast.success('Campaign stopped; unsent messages withdrawn');
                      else toast.error(res.error);
                      router.refresh();
                    })
                  }
                >
                  Stop
                </Button>
              )}
          </div>
          <p className="text-muted-foreground line-clamp-2 text-sm">{c.body}</p>
          <p className="text-muted-foreground text-xs">
            {c.status === 'scheduled'
              ? `Sends ${when(c.scheduledFor)}`
              : `Started ${when(c.startedAt)}`}
            {' · '}
            {c.stats.queued} queued · {c.stats.delivered} sent · {c.stats.replied} replied ·{' '}
            {c.stats.skipped} skipped{c.stats.failed ? ` · ${c.stats.failed} failed` : ''}
          </p>
        </div>
      ))}
    </div>
  );
}

function AddSubscriber() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [term, setTerm] = useState('');
  const [results, setResults] = useState<{ id: string; name: string | null }[]>([]);
  const [picked, setPicked] = useState<{ id: string; name: string | null } | null>(null);
  const [note, setNote] = useState('');

  useEffect(() => {
    const t = setTimeout(() => {
      void listUnaskedContacts(term)
        .then(setResults)
        .catch(() => setResults([]));
    }, 250);
    return () => clearTimeout(t);
  }, [term]);

  return (
    <div className="space-y-3 rounded-lg border p-4">
      <div>
        <p className="text-sm font-medium">Add a subscriber</p>
        <p className="text-muted-foreground text-xs">
          The best evidence is their own words: ask by text and a YES subscribes them. If they
          agreed elsewhere, record how. Anyone can also text JOIN to subscribe themselves.
        </p>
      </div>
      {!picked ? (
        <>
          <Input
            placeholder="Search people you have talked to"
            value={term}
            onChange={(e) => setTerm(e.target.value)}
          />
          {results.length > 0 && (
            <div className="max-h-48 divide-y overflow-y-auto rounded-md border">
              {results.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setPicked(r)}
                  className="hover:bg-accent block w-full px-3 py-1.5 text-left text-sm"
                >
                  {r.name || 'Unnamed contact'}
                </button>
              ))}
            </div>
          )}
        </>
      ) : (
        <div className="space-y-2">
          <p className="text-sm">
            <span className="font-medium">{picked.name || 'Unnamed contact'}</span>{' '}
            <button
              type="button"
              className="text-muted-foreground text-xs underline"
              onClick={() => setPicked(null)}
            >
              change
            </button>
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  const res = await requestOptIn(picked.id);
                  if (!res.ok) return void toast.error(res.error);
                  toast.success('Asked them by text; a YES subscribes them');
                  setPicked(null);
                  router.refresh();
                })
              }
            >
              Ask by text
            </Button>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-64 flex-1 space-y-1">
              <Label htmlFor="consent-note">Or record consent they already gave</Label>
              <Input
                id="consent-note"
                placeholder="e.g. Signed up on the website form, 3 Dec"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </div>
            <Button
              size="sm"
              variant="outline"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  const res = await setConsent({
                    contactId: picked.id,
                    status: 'subscribed',
                    note,
                  });
                  if (!res.ok) return void toast.error(res.error);
                  toast.success('Subscribed');
                  setPicked(null);
                  setNote('');
                  router.refresh();
                })
              }
            >
              Record consent
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function SubscriberList({ subscribers }: { subscribers: SubscriberRow[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  if (!subscribers.length) {
    return <p className="text-muted-foreground text-sm">Nobody has subscribed yet.</p>;
  }
  return (
    <div className="divide-y rounded-lg border">
      {subscribers.map((s) => {
        const last = s.history[s.history.length - 1];
        return (
          <div key={s.contactId} className="flex items-center justify-between gap-3 p-3">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{s.name || 'Unnamed contact'}</p>
              <p className="text-muted-foreground text-xs">
                {SOURCE_LABELS[s.source] ?? s.source} · {when(s.updatedAt)}
                {last?.note ? ` · “${last.note}”` : ''}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Badge variant={s.status === 'subscribed' ? 'brand' : 'secondary'}>
                {s.status === 'pending' ? 'asked' : s.status}
              </Badge>
              {s.status !== 'unsubscribed' && (
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={pending}
                  onClick={() =>
                    start(async () => {
                      const res = await setConsent({
                        contactId: s.contactId,
                        status: 'unsubscribed',
                        note: 'Removed by a teammate',
                      });
                      if (!res.ok) toast.error(res.error);
                      router.refresh();
                    })
                  }
                >
                  Remove
                </Button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
