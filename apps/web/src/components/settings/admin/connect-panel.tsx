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
  registerHubSpotChannel,
  removeVendorApp,
  saveConnection,
  saveVendorApp,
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
    text: 'Answer texts from HubSpot’s own inbox, and sign in without a key.',
  },
  {
    id: 'zendesk',
    name: 'Zendesk',
    text: 'Answer texts from Agent Workspace. Uses your own API key.',
  },
] as const;

type Vendor = 'gohighlevel' | 'hubspot';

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

function Docs({ page, children }: { page: string; children: React.ReactNode }) {
  return (
    <a
      className="text-brand underline-offset-4 hover:underline"
      href={`${DOCS}/${page}`}
      target="_blank"
      rel="noreferrer"
    >
      {children}
    </a>
  );
}

function CopyValue({ label, value }: { label: string; value: string }) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[12px] font-medium">{label}</p>
        <Button
          type="button"
          size="xs"
          variant="ghost"
          aria-label={`Copy ${label}`}
          onClick={() =>
            void navigator.clipboard.writeText(value).then(
              () => toast.success('Copied.'),
              () => toast.error('Couldn’t copy. Select the text instead.'),
            )
          }
        >
          Copy
        </Button>
      </div>
      <code className="bg-secondary/60 block max-h-32 select-all overflow-auto whitespace-pre-wrap break-all rounded-md border px-2 py-1.5 font-mono text-[11.5px]">
        {value}
      </code>
    </div>
  );
}

/** Enter the developer app this Comms signs in with, once per vendor. */
function OwnAppDialog({
  vendor,
  state,
  onClose,
  reload,
}: {
  vendor: Vendor;
  state: ConnectState;
  onClose: () => void;
  reload: () => Promise<void>;
}) {
  const { busy, run } = useAction(reload);
  const app = state.apps[vendor];
  const name = vendor === 'hubspot' ? 'HubSpot' : 'GoHighLevel';
  const [clientId, setClientId] = useState(app?.clientId ?? '');
  const [clientSecret, setClientSecret] = useState('');
  const { setup } = state;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <div className="flex items-center gap-2.5">
            <AppIcon name={name} domain={DOMAIN[vendor]} />
            <DialogTitle>Your {name} app</DialogTitle>
          </div>
          <DialogDescription>
            Make a private app in your own {name} developer account, once. It’s free, needs no
            review, and connects {name} straight to this Comms.{' '}
            <Docs page={`${vendor === 'hubspot' ? 'hubspot-inbox' : 'gohighlevel'}.md`}>
              Step-by-step guide
            </Docs>
          </DialogDescription>
        </DialogHeader>

        {!state.publicUrl.startsWith('https://') && (
          <div className="border-warning/30 flex gap-2 rounded-lg border p-2.5 text-[12px]">
            <AlertTriangle className="text-warning mt-0.5 h-3.5 w-3.5 shrink-0" />
            <p className="text-muted-foreground min-w-0">
              {name} needs to reach this Comms at an https address, and it is at {state.publicUrl}.{' '}
              <Docs page="connect.md#a-public-address">How to get one</Docs>
            </p>
          </div>
        )}

        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void run(
              'save',
              async () => {
                const saved = await saveVendorApp(vendor, { clientId, clientSecret });
                return saved.ok ? connectAccount(vendor) : saved;
              },
              (r) => window.location.assign(r.url),
            );
          }}
        >
          {vendor === 'gohighlevel' ? (
            <>
              <CopyValue label="Redirect URL" value={setup.redirectUrl} />
              <CopyValue
                label="Webhook URL and SMS delivery URL"
                value={setup.goHighLevelWebhookUrl}
              />
              <CopyValue label="Scopes" value={setup.goHighLevelScopes} />
            </>
          ) : (
            <CopyValue label="app-hsmeta.json" value={setup.hubSpotConfig} />
          )}
          <Field
            id="app-client-id"
            label="Client ID"
            value={clientId}
            onChange={(e) => setClientId(e.target.value)}
          />
          <Field
            id="app-client-secret"
            label="Client secret"
            type="password"
            placeholder={app ? '•••••••• (saved, leave blank to keep)' : undefined}
            value={clientSecret}
            onChange={(e) => setClientSecret(e.target.value)}
          />
          <DialogFooter className="flex-wrap gap-2 sm:justify-between">
            {app ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="text-destructive"
                disabled={!!busy}
                onClick={() => {
                  if (
                    !confirm(`Remove your ${name} app? Accounts signed in through it stop working.`)
                  )
                    return;
                  void run('remove', () => removeVendorApp(vendor), onClose);
                }}
              >
                Remove
              </Button>
            ) : (
              <span />
            )}
            <Button
              type="submit"
              size="sm"
              disabled={!!busy || !clientId.trim() || !(app || clientSecret.trim())}
            >
              {busy === 'save' && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              Save and sign in
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** HubSpot only makes channels for a developer API key, which is used once here. */
function HubSpotRegister({
  moved,
  busy,
  onSave,
}: {
  moved: boolean;
  busy: boolean;
  onSave: (v: { appId: string; developerKey: string }) => void;
}) {
  const [appId, setAppId] = useState('');
  const [developerKey, setDeveloperKey] = useState('');
  return (
    <form
      className="space-y-3 rounded-lg border p-3"
      onSubmit={(e) => {
        e.preventDefault();
        onSave({ appId, developerKey });
      }}
    >
      <p className="text-muted-foreground text-[12px] leading-relaxed">
        {moved
          ? 'Comms has a new address since HubSpot’s channel was set up, so replies written there don’t arrive. Enter these again to update it.'
          : 'Contact sync and the sidebar already work through the HubSpot app. To also answer texts from HubSpot’s own inbox, give your app a channel.'}{' '}
        <Docs page="hubspot-inbox.md#answer-from-hubspots-inbox">Where to find these</Docs>
      </p>
      <Field
        id="hs-app-id"
        label="App ID"
        inputMode="numeric"
        value={appId}
        onChange={(e) => setAppId(e.target.value)}
      />
      <Field
        id="hs-dev-key"
        label="Developer API key"
        type="password"
        help="Used once to set the channel up. Comms doesn’t keep it."
        value={developerKey}
        onChange={(e) => setDeveloperKey(e.target.value)}
      />
      <Button
        type="submit"
        size="sm"
        variant="outline"
        disabled={busy || !appId.trim() || !developerKey.trim()}
      >
        {moved ? 'Update channel' : 'Set up channel'}
      </Button>
    </form>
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
        Choose the HubSpot inbox your texts should show up in.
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
  // Through a relay, the channel is the relay's business.
  const channel = c.ownApp ? (state.apps.hubspot?.channel ?? 'none') : 'ready';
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
            <Docs page={`${c.provider === 'hubspot' ? 'hubspot-inbox' : c.provider}.md`}>
              Guide
            </Docs>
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
          {c.provider === 'hubspot' && c.status === 'connected' && channel !== 'ready' && (
            <HubSpotRegister
              moved={channel === 'moved'}
              busy={!!busy}
              onSave={(v) =>
                run(
                  'register',
                  () => registerHubSpotChannel(v),
                  () => toast.success('HubSpot has the channel.'),
                )
              }
            />
          )}
          {c.provider === 'hubspot' &&
            c.status === 'connected' &&
            channel === 'ready' &&
            !c.ready && (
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
          <p className="text-sm font-medium">Using a relay</p>
          <p className="text-muted-foreground truncate text-[11.5px]">
            {state.offers ? state.relayUrl : `${state.relayUrl} is not answering right now.`}
          </p>
        </div>
        <Button
          size="sm"
          variant="ghost"
          disabled={!!busy}
          onClick={() => {
            if (!confirm('Turn off the relay? Accounts signed in through it stop working.')) return;
            void run('off', turnOffConnect);
          }}
        >
          Turn off
        </Button>
      </div>
    );

  return (
    <details className="rounded-lg border px-3 py-2.5" open={Boolean(state.suggestedRelayUrl)}>
      <summary className="cursor-pointer text-[13px] font-medium">
        No public address? Use a relay
      </summary>
      <form
        className="mt-3 space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void run(
            'on',
            () => turnOnConnect(url, code),
            () => toast.success('The relay is on.'),
          );
        }}
      >
        <p className="text-muted-foreground text-[12.5px] leading-relaxed">
          These services have to reach your Comms at an https address. If it can’t have one, a small
          relay on any server you trust can collect their messages for it, encrypted so only this
          Comms can read what waits there. <Docs page="connect.md#run-a-relay">How to run one</Docs>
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
          Use this relay
        </Button>
      </form>
    </details>
  );
}

export function ConnectPanel() {
  const [state, setState] = useState<ConnectState | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [appFor, setAppFor] = useState<Vendor | null>(null);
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

  // Back from signing in. Through a relay the account itself arrives by way of
  // the worker a moment later, so look for it a few times.
  const outcome = params.get('connect');
  useEffect(() => {
    if (!outcome) return;
    const rest = new URLSearchParams(params.toString());
    rest.delete('connect');
    rest.delete('provider');
    router.replace(`${pathname}?${rest}`, { scroll: false });
    if (outcome !== 'ok') return void toast.error(RETURN_MESSAGE[outcome] ?? RETURN_MESSAGE.failed);
    toast.success('Signed in. Open the account under Other inboxes to finish.');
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
                {(c.lastError ||
                  (c.provider === 'hubspot' &&
                    c.ownApp &&
                    state.apps.hubspot?.channel === 'moved')) && (
                  <AlertTriangle className="text-warning h-3.5 w-3.5" />
                )}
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

        <div className="grid gap-2 sm:grid-cols-2">
          {OFFERS.map((o) => (
            <div key={o.id} className="flex items-start gap-2.5 rounded-lg border px-3 py-2.5">
              <AppIcon name={o.name} domain={DOMAIN[o.id]} />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">{o.name}</p>
                <p className="text-muted-foreground mt-0.5 text-[11.5px] leading-snug">{o.text}</p>
                {o.id !== 'zendesk' && state.apps[o.id] && (
                  <button
                    type="button"
                    className="text-brand mt-1 text-[11.5px] underline-offset-4 hover:underline"
                    onClick={() => setAppFor(o.id)}
                  >
                    Your {o.name} app
                  </button>
                )}
              </div>
              <Button
                size="xs"
                variant="outline"
                disabled={!!busy}
                onClick={() =>
                  o.id === 'zendesk'
                    ? run(o.id, addZendesk, (r) => setOpenId(r.id))
                    : !state.apps[o.id] && !state.offers?.includes(o.id)
                      ? setAppFor(o.id)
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

        <RelaySetup key={state.relayUrl ?? ''} state={state} reload={reload} />
      </CardContent>
      {appFor && (
        <OwnAppDialog
          vendor={appFor}
          state={state}
          onClose={() => setAppFor(null)}
          reload={reload}
        />
      )}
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
