'use client';

import { useCallback, useEffect, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { toast } from 'sonner';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { formatDistanceToNow } from 'date-fns';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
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
} from '@/components/ui/dialog';
import { AppIcon } from '@/components/settings/admin/apps-tab';
import {
  addHubSpotChannel,
  addZendesk,
  connectAccount,
  disconnectAccount,
  getConnectState,
  hubSpotInboxes,
  saveConnection,
  saveZendeskKeys,
  turnOffConnect,
  turnOnConnect,
  type ConnectState,
} from '@/server/actions/connect';

/**
 * Outside inboxes: GoHighLevel, HubSpot and Zendesk reading and sending texts
 * through a Comms inbox. All of it is optional and starts switched off.
 */

type Connection = ConnectState['connections'][number];

const DOCS = 'https://github.com/shifulaboratories/comms/blob/main/docs';
const DOMAIN = { gohighlevel: 'gohighlevel.com', hubspot: 'hubspot.com', zendesk: 'zendesk.com' };

const OFFERS = [
  {
    id: 'gohighlevel',
    name: 'GoHighLevel',
    text: 'Send and receive a sub-account’s SMS as iMessage, workflows included.',
  },
  {
    id: 'hubspot',
    name: 'HubSpot',
    text: 'Sign in instead of pasting a key, and answer texts from HubSpot’s inbox.',
  },
  {
    id: 'zendesk',
    name: 'Zendesk',
    text: 'Answer texts from Agent Workspace. Uses your own API key.',
  },
] as const;

const RETURN_MESSAGE: Record<string, string> = {
  cancelled: 'Nothing was connected.',
  failed: 'The sign-in didn’t go through. Try again.',
  subaccount: 'Choose a single sub-account, not the whole agency.',
};

type Result = { ok: true } | { ok: false; error: string };

/** Runs one action at a time, reports its error, and says which is running. */
function useAction(reload: () => Promise<void>) {
  const [busy, setBusy] = useState<string | null>(null);
  const run = async <T extends Result>(
    label: string,
    fn: () => Promise<T>,
    done?: (r: Extract<T, { ok: true }>) => void,
  ) => {
    setBusy(label);
    try {
      const r = await fn();
      if (!r.ok) toast.error(r.error);
      else done?.(r as Extract<T, { ok: true }>);
      await reload();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(null);
    }
  };
  return { busy, run };
}

function Field({
  id,
  label,
  help,
  ...input
}: { id: string; label: string; help?: string } & React.ComponentProps<typeof Input>) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-[13px]">
        {label}
      </Label>
      <Input id={id} autoComplete="off" {...input} />
      {help && <p className="text-muted-foreground text-[11.5px] leading-snug">{help}</p>}
    </div>
  );
}

function Pick({
  id,
  label,
  value,
  options,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  options: { id: string; name: string }[];
  onChange: (v: string) => void;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-[13px]">
        {label}
      </Label>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="border-input bg-background h-9 w-full rounded-md border px-2 text-sm"
      >
        <option value="">Choose…</option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
    </div>
  );
}

function Toggle({
  id,
  label,
  checked,
  onChange,
}: {
  id: string;
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <Label htmlFor={id} className="text-[13px] font-normal">
        {label}
      </Label>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </div>
  );
}

function ZendeskKeys({
  c,
  publicUrl,
  busy,
  onSave,
}: {
  c: Connection;
  publicUrl: string;
  busy: boolean;
  onSave: (v: Parameters<typeof saveZendeskKeys>[1]) => void;
}) {
  const [v, setV] = useState({
    subdomain: c.subdomain ?? '',
    appId: c.ready ? c.accountId : '',
    keyId: '',
    keySecret: '',
    webhookSecret: '',
  });
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setV((cur) => ({ ...cur, [k]: e.target.value }));
  const saved = c.ready ? '•••••••• (saved, leave blank to keep)' : undefined;
  return (
    <form
      className="space-y-3 rounded-lg border p-3"
      onSubmit={(e) => {
        e.preventDefault();
        onSave(v);
      }}
    >
      <p className="text-muted-foreground text-[12px] leading-relaxed">
        In Zendesk, open Admin Center → Apps and integrations → Conversations integrations and
        create one. Give it this webhook address, subscribed to conversation messages:
      </p>
      <code className="bg-secondary/60 block select-all break-all rounded-md border px-2 py-1.5 font-mono text-[12px]">
        {c.hookUrl ?? `${publicUrl}/api/connect/zendesk/${c.id}`}
      </code>
      <Field
        id="zd-subdomain"
        label="Subdomain"
        placeholder="yourcompany"
        value={v.subdomain}
        onChange={set('subdomain')}
      />
      <Field id="zd-app" label="App ID" value={v.appId} onChange={set('appId')} />
      <Field
        id="zd-key"
        label="Key ID"
        placeholder={saved}
        value={v.keyId}
        onChange={set('keyId')}
      />
      <Field
        id="zd-secret"
        label="Secret key"
        type="password"
        placeholder={saved}
        value={v.keySecret}
        onChange={set('keySecret')}
      />
      <Field
        id="zd-shared"
        label="Webhook shared secret"
        type="password"
        placeholder={saved}
        value={v.webhookSecret}
        onChange={set('webhookSecret')}
      />
      <Button type="submit" size="sm" variant="outline" disabled={busy}>
        Save keys
      </Button>
    </form>
  );
}

function HubSpotChannel({
  c,
  busy,
  onAdd,
}: {
  c: Connection;
  busy: boolean;
  onAdd: (inboxId: string, address: string) => void;
}) {
  const [inboxes, setInboxes] = useState<{ id: string; name: string }[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [inboxId, setInboxId] = useState('');
  const [address, setAddress] = useState('');
  useEffect(() => {
    void hubSpotInboxes(c.id).then((r) => (r.ok ? setInboxes(r.inboxes) : setError(r.error)));
  }, [c.id]);
  return (
    <div className="space-y-3 rounded-lg border p-3">
      <p className="text-muted-foreground text-[12px] leading-relaxed">
        Contact sync and the sidebar already work through the HubSpot app. To also answer texts from
        HubSpot’s own inbox, add Comms to it as a channel.
      </p>
      {error ? (
        <p className="text-destructive text-[12px]">{error}</p>
      ) : (
        <>
          <Pick
            id="hs-inbox"
            label="HubSpot inbox"
            value={inboxId}
            options={inboxes ?? []}
            onChange={setInboxId}
          />
          <Field
            id="hs-address"
            label="Your iMessage number or email"
            placeholder="+15551234567"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
          />
          <Button
            size="sm"
            variant="outline"
            disabled={busy || !inboxId || !address.trim()}
            onClick={() => onAdd(inboxId, address)}
          >
            Add channel
          </Button>
        </>
      )}
    </div>
  );
}

function ConnectionDialog({
  c,
  state,
  onClose,
  reload,
}: {
  c: Connection;
  state: ConnectState;
  onClose: () => void;
  reload: () => Promise<void>;
}) {
  const { busy, run } = useAction(reload);
  const [inboxId, setInboxId] = useState(c.inboxId ?? '');
  const [limits, setLimits] = useState(c.limits);
  const [createContacts, setCreateContacts] = useState(c.createContacts);
  const [sendBotReplies, setSendBotReplies] = useState(c.sendBotReplies);
  const limit = (k: keyof typeof limits) => ({
    type: 'number',
    min: 0,
    value: Number.isNaN(limits[k]) ? '' : limits[k],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
      setLimits((cur) => ({ ...cur, [k]: e.target.valueAsNumber })),
  });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <div className="flex items-center gap-2.5">
            <AppIcon name={c.providerName} domain={DOMAIN[c.provider]} />
            <DialogTitle>{c.label}</DialogTitle>
          </div>
          <DialogDescription>
            {c.ready
              ? 'Copies new texts there, and sends what your team writes there as iMessage.'
              : 'One more step before texts can flow.'}{' '}
            <a
              className="text-brand underline-offset-4 hover:underline"
              href={`${DOCS}/${c.provider === 'hubspot' ? 'connect' : c.provider}.md`}
              target="_blank"
              rel="noreferrer"
            >
              Guide
            </a>
          </DialogDescription>
        </DialogHeader>

        {c.lastError && (
          <div className="border-destructive/25 bg-destructive-muted/40 flex gap-2 rounded-lg border p-2.5 text-[12px]">
            <AlertTriangle className="text-destructive mt-0.5 h-3.5 w-3.5 shrink-0" />
            <p className="text-muted-foreground min-w-0 break-words">{c.lastError}</p>
          </div>
        )}

        <div className="space-y-4">
          {c.provider === 'zendesk' && (
            <ZendeskKeys
              c={c}
              publicUrl={state.publicUrl}
              busy={!!busy}
              onSave={(v) =>
                run(
                  'keys',
                  () => saveZendeskKeys(c.id, v),
                  () => toast.success('Zendesk accepted the keys.'),
                )
              }
            />
          )}
          {c.provider === 'hubspot' && c.status === 'connected' && !c.ready && (
            <HubSpotChannel
              c={c}
              busy={!!busy}
              onAdd={(id, address) =>
                run(
                  'channel',
                  () => addHubSpotChannel(c.id, id, address),
                  () => toast.success('Channel added. Switch it on when you’re ready.'),
                )
              }
            />
          )}

          {c.ready && (
            <>
              <Pick
                id="cx-inbox"
                label="Comms inbox"
                value={inboxId}
                options={state.inboxes}
                onChange={setInboxId}
              />
              {c.provider === 'gohighlevel' && (
                <Toggle
                  id="cx-contacts"
                  label="Add people who text in as GoHighLevel contacts"
                  checked={createContacts}
                  onChange={setCreateContacts}
                />
              )}
              {c.provider === 'zendesk' && (
                <Toggle
                  id="cx-bots"
                  label="Also send what Zendesk’s bots write"
                  checked={sendBotReplies}
                  onChange={setSendBotReplies}
                />
              )}
              {c.provider !== 'zendesk' && (
                <fieldset className="space-y-3 rounded-lg border p-3">
                  <legend className="px-1 text-[13px] font-medium">
                    Texting people who never texted you
                  </legend>
                  <p className="text-muted-foreground text-[12px] leading-relaxed">
                    Apple can block a number that messages many strangers. These limits don’t apply
                    to anyone who has written to you.
                  </p>
                  <Field id="cx-new" label="New people per day" {...limit('newContactsPerDay')} />
                  <Field
                    id="cx-rate"
                    label="Pause when fewer than this % reply"
                    help="Judged on the last two weeks, from 20 people up. 0 turns it off."
                    {...limit('minReplyRate')}
                  />
                  <Field
                    id="cx-unanswered"
                    label="Texts in a row without an answer"
                    {...limit('maxUnanswered')}
                    min={1}
                  />
                </fieldset>
              )}
            </>
          )}

          {c.refused.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-[13px] font-medium">Not sent lately</p>
              {c.refused.map((r, i) => (
                <p key={i} className="text-muted-foreground text-[12px] leading-snug">
                  {r.error}{' '}
                  <span className="opacity-70">
                    {formatDistanceToNow(new Date(r.at), { addSuffix: true })}
                  </span>
                </p>
              ))}
            </div>
          )}
        </div>

        <DialogFooter className="flex-wrap gap-2 sm:justify-between">
          <Button
            variant="ghost"
            size="sm"
            className="text-destructive"
            disabled={!!busy}
            onClick={() => {
              if (!confirm(`Disconnect ${c.label}? Conversations stay in Comms.`)) return;
              void run('remove', () => disconnectAccount(c.id), onClose);
            }}
          >
            Disconnect
          </Button>
          {c.ready && (
            <Button
              size="sm"
              disabled={!!busy}
              onClick={() =>
                run(
                  'save',
                  () =>
                    saveConnection(c.id, {
                      inboxId: inboxId || undefined,
                      createContacts,
                      sendBotReplies,
                      ...(c.provider === 'zendesk' ? {} : { limits }),
                    }),
                  () => toast.success('Saved.'),
                )
              }
            >
              {busy === 'save' && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              Save
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RelaySetup({ state, reload }: { state: ConnectState; reload: () => Promise<void> }) {
  const [url, setUrl] = useState(state.suggestedRelayUrl);
  const [code, setCode] = useState('');
  const { busy, run } = useAction(reload);

  if (state.relayUrl)
    return (
      <div className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5">
        <div className="min-w-0">
          <p className="text-sm font-medium">Comms Connect is on</p>
          <p className="text-muted-foreground truncate text-[11.5px]">
            {state.offers ? state.relayUrl : `${state.relayUrl} is not answering right now.`}
          </p>
        </div>
        <Button
          size="sm"
          variant="ghost"
          disabled={!!busy}
          onClick={() => {
            if (!confirm('Turn off Comms Connect? Accounts signed in through it stop working.'))
              return;
            void run('off', turnOffConnect);
          }}
        >
          Turn off
        </Button>
      </div>
    );

  return (
    <form
      className="space-y-3 rounded-lg border p-3"
      onSubmit={(e) => {
        e.preventDefault();
        void run(
          'on',
          () => turnOnConnect(url, code),
          () => toast.success('Comms Connect is on.'),
        );
      }}
    >
      <p className="text-muted-foreground text-[12.5px] leading-relaxed">
        GoHighLevel and HubSpot only talk to one fixed web address, which a self-hosted Comms isn’t.
        Comms Connect is a small relay that passes their messages on, encrypted so only this Comms
        can read what waits there. You can{' '}
        <a
          className="text-brand underline-offset-4 hover:underline"
          href={`${DOCS}/connect.md`}
          target="_blank"
          rel="noreferrer"
        >
          run your own
        </a>
        .
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field
          id="relay-url"
          label="Relay address"
          placeholder="https://connect.example.com"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
        />
        <Field
          id="relay-code"
          label="Access code, if it needs one"
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
      </div>
      <Button type="submit" size="sm" variant="outline" disabled={!!busy || !url.trim()}>
        {busy && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
        Turn on Comms Connect
      </Button>
    </form>
  );
}

export function ConnectPanel() {
  const [state, setState] = useState<ConnectState | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();

  const reload = useCallback(async () => {
    try {
      setState(await getConnectState());
    } catch (err) {
      toast.error((err as Error).message);
    }
  }, []);
  const { busy, run } = useAction(reload);
  useEffect(() => void reload(), [reload]);

  // Back from signing in. The account itself arrives through the worker a
  // moment later, so look for it a few times.
  const outcome = params.get('connect');
  useEffect(() => {
    if (!outcome) return;
    const rest = new URLSearchParams(params.toString());
    rest.delete('connect');
    rest.delete('provider');
    router.replace(`${pathname}?${rest}`, { scroll: false });
    if (outcome !== 'ok') return void toast.error(RETURN_MESSAGE[outcome] ?? RETURN_MESSAGE.failed);
    toast.success('Signed in. Your account will show up here in a moment.');
    // Not cleaned up on purpose: the replace above re-runs this effect at once.
    for (const s of [1, 3, 6, 12, 20]) setTimeout(() => void reload(), s * 1000);
  }, [outcome, params, pathname, router, reload]);

  if (!state) return null;
  const open = state.connections.find((c) => c.id === openId);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Other inboxes</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-muted-foreground text-[12.5px] leading-relaxed">
          Let a team that works somewhere else read and answer texts from there. Each one stays
          switched off until you turn it on.
        </p>

        {state.connections.map((c) => (
          <div key={c.id} className="flex items-center gap-2.5 rounded-lg border px-3 py-2.5">
            <AppIcon name={c.providerName} domain={DOMAIN[c.provider]} />
            <button
              type="button"
              onClick={() => setOpenId(c.id)}
              className="min-w-0 flex-1 text-left"
            >
              <p className="flex items-center gap-2 truncate text-sm font-medium">
                {c.label}
                {c.lastError && <AlertTriangle className="text-warning h-3.5 w-3.5" />}
              </p>
              <p className="text-muted-foreground text-[11.5px]">
                {c.status === 'disconnected'
                  ? `${c.providerName} · signed out, connect it again`
                  : !c.ready
                    ? c.provider === 'hubspot'
                      ? 'HubSpot app signed in · inbox channel not added'
                      : `${c.providerName} · open to finish setup`
                    : `${c.providerName} · ${state.inboxes.find((i) => i.id === c.inboxId)?.name ?? 'no inbox chosen'}`}
              </p>
            </button>
            {c.ready ? (
              <Switch
                checked={c.enabled}
                disabled={!!busy}
                aria-label={`${c.enabled ? 'Switch off' : 'Switch on'} ${c.label}`}
                onCheckedChange={(enabled) =>
                  run('toggle', () => saveConnection(c.id, { enabled }))
                }
              />
            ) : (
              <Button size="xs" variant="outline" onClick={() => setOpenId(c.id)}>
                Set up
              </Button>
            )}
          </div>
        ))}

        <RelaySetup key={state.relayUrl ?? ''} state={state} reload={reload} />

        <div className="grid gap-2 sm:grid-cols-2">
          {OFFERS.filter((o) => o.id === 'zendesk' || state.offers?.includes(o.id)).map((o) => (
            <div key={o.id} className="flex items-start gap-2.5 rounded-lg border px-3 py-2.5">
              <AppIcon name={o.name} domain={DOMAIN[o.id]} />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">{o.name}</p>
                <p className="text-muted-foreground mt-0.5 text-[11.5px] leading-snug">{o.text}</p>
              </div>
              <Button
                size="xs"
                variant="outline"
                disabled={!!busy}
                onClick={() =>
                  o.id === 'zendesk'
                    ? run(o.id, addZendesk, (r) => setOpenId(r.id))
                    : run(
                        o.id,
                        () => connectAccount(o.id),
                        (r) => window.location.assign(r.url),
                      )
                }
              >
                Connect
              </Button>
            </div>
          ))}
        </div>
      </CardContent>
      {open && (
        <ConnectionDialog
          key={`${open.id}-${open.ready}`}
          c={open}
          state={state}
          onClose={() => setOpenId(null)}
          reload={reload}
        />
      )}
    </Card>
  );
}
