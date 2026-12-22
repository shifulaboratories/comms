'use client';

import { useCallback, useEffect, useState, useTransition } from 'react';
import { toast } from 'sonner';
import {
  AlertTriangle,
  BookOpen,
  Check,
  Copy,
  Link2,
  Loader2,
  Plus,
  RefreshCw,
} from 'lucide-react';
import { formatDistanceToNow } from 'date-fns';
import type { PluginManifest, SettingField } from '@comms/plugin-sdk';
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
import {
  installApp,
  listApps,
  refreshRemoteApp,
  saveAppSettings,
  setAppEnabled,
  syncAppNow,
  testApp,
  uninstallApp,
  type AppCatalogItem,
} from '@/server/actions/apps';
import { ConnectPanel } from '@/components/settings/admin/connect-panel';
import { CHAT_APP_IDS, ChatAppSetup, ChatPeopleList } from './chat-app-setup';
import { cn } from '@/lib/utils';

/**
 * Apps: installable plugins. Nothing is installed by default — each app is
 * dormant until an admin installs it here, and can be switched off or
 * removed at any time. Third parties can publish their own apps and anyone
 * can install them by manifest URL.
 */

const DOCS_URL = 'https://github.com/shifulaboratories/comms/blob/main/docs/plugins.md';

const CATEGORY_LABEL: Record<string, string> = {
  commerce: 'Commerce',
  payments: 'Payments',
  crm: 'CRM',
  support: 'Support',
  productivity: 'Productivity',
  other: 'Other',
};

const CAPABILITY_LABEL: Record<string, string> = {
  lookup: 'Sidebar lookup',
  crm: 'CRM sync',
  events: 'Events',
  actions: 'Reply actions',
  webhooks: 'Live updates',
  calendar: 'Calendar',
};

/**
 * Each vendor's own favicon, with the initial tile as the fallback.
 *
 * Fetched from the vendor rather than bundled: brand marks get redrawn and a
 * stale copy checked into the repo is worse than none. The fallback matters
 * more than usual here — a self-hosted instance may be air-gapped or behind a
 * proxy that blocks the request, and this page must not render broken images
 * when it does.
 */
export function AppIcon({
  name,
  domain,
  iconUrl,
  size = 'md',
}: {
  name: string;
  domain?: string | null;
  iconUrl?: string | null;
  size?: 'sm' | 'md';
}) {
  const [failed, setFailed] = useState(false);
  const src = iconUrl || (domain ? `https://${domain}/favicon.ico` : null);
  const box = size === 'sm' ? 'h-5 w-5 rounded-md' : 'h-8 w-8 rounded-lg';
  const img = size === 'sm' ? 'h-3.5 w-3.5' : 'h-[18px] w-[18px]';

  if (failed || !src) {
    return (
      <div
        className={cn(
          'bg-secondary text-muted-foreground grid shrink-0 place-items-center font-bold',
          box,
          size === 'sm' ? 'text-[10px]' : 'text-[13px]',
        )}
      >
        {name[0]}
      </div>
    );
  }
  return (
    <div className={cn('bg-surface grid shrink-0 place-items-center overflow-hidden border', box)}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src}
        alt=""
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={cn('object-contain', img)}
      />
    </div>
  );
}

function CopyValue({ value }: { value: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="flex items-center gap-2">
      <code className="bg-secondary/60 min-w-0 flex-1 truncate rounded-md border px-2 py-1.5 font-mono text-[12px]">
        {value}
      </code>
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={async () => {
          await navigator.clipboard.writeText(value);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        }}
      >
        {done ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
      </Button>
    </div>
  );
}

function SettingInput({
  field,
  value,
  secretSet,
  onChange,
}: {
  field: SettingField;
  value: unknown;
  secretSet: boolean;
  onChange: (v: unknown) => void;
}) {
  const id = `app-setting-${field.key}`;
  if (field.type === 'boolean') {
    return (
      <div className="flex items-center justify-between gap-3">
        <div className="space-y-0.5">
          <Label htmlFor={id} className="text-[13px] font-normal">
            {field.label}
          </Label>
          {field.help && (
            <p className="text-muted-foreground text-[11.5px] leading-snug">{field.help}</p>
          )}
        </div>
        <Switch id={id} checked={Boolean(value)} onCheckedChange={(v) => onChange(v)} />
      </div>
    );
  }
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-[13px]">
        {field.label}
        {field.required && <span className="text-destructive ml-0.5">*</span>}
      </Label>
      {field.type === 'select' ? (
        <select
          id={id}
          value={String(value ?? '')}
          onChange={(e) => onChange(e.target.value)}
          className="border-input bg-background h-9 w-full rounded-md border px-2 text-sm"
        >
          {field.options?.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      ) : (
        <Input
          id={id}
          type={field.type === 'secret' ? 'password' : field.type === 'number' ? 'number' : 'text'}
          autoComplete="off"
          value={String(value ?? '')}
          placeholder={
            field.type === 'secret' && secretSet
              ? '•••••••• (saved, leave blank to keep)'
              : field.placeholder
          }
          onChange={(e) => onChange(e.target.value)}
        />
      )}
      {field.help && (
        <p className="text-muted-foreground text-[11.5px] leading-snug">{field.help}</p>
      )}
    </div>
  );
}

function initialValues(manifest: PluginManifest, saved?: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const f of manifest.settings) {
    if (f.type === 'secret') out[f.key] = '';
    else out[f.key] = saved?.[f.key] ?? f.default ?? (f.type === 'boolean' ? false : '');
  }
  return out;
}

function AppDialog({
  item,
  open,
  onOpenChange,
  onChanged,
}: {
  item: AppCatalogItem | null;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onChanged: () => void;
}) {
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    if (item) setValues(initialValues(item.manifest, item.installation?.values));
  }, [item]);

  if (!item) return null;
  const { manifest, installation } = item;
  const installed = Boolean(installation);

  async function run<T extends { ok: boolean; error?: string }>(
    label: string,
    fn: () => Promise<T>,
    success?: (r: T) => void,
  ) {
    setBusy(label);
    try {
      const r = await fn();
      if (!r.ok) toast.error(r.error ?? 'Something went wrong');
      else success?.(r);
    } finally {
      setBusy(null);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <div className="flex items-center gap-2.5">
            <AppIcon name={manifest.name} domain={manifest.domain} iconUrl={manifest.iconUrl} />
            <div>
              <DialogTitle>{manifest.name}</DialogTitle>
              <p className="text-muted-foreground text-[11.5px]">
                {manifest.capabilities.map((c) => CAPABILITY_LABEL[c] ?? c).join(' · ')}
                {item.source === 'remote'
                  ? ' · Remote app'
                  : item.source === 'package'
                    ? ' · Package'
                    : ''}
              </p>
            </div>
          </div>
          <DialogDescription>{manifest.description}</DialogDescription>
        </DialogHeader>

        {installation?.lastError && (
          <div className="border-destructive/25 bg-destructive-muted/40 flex gap-2 rounded-lg border p-2.5 text-[12px]">
            <AlertTriangle className="text-destructive mt-0.5 h-3.5 w-3.5 shrink-0" />
            <div>
              <p className="font-medium">Last error</p>
              <p className="text-muted-foreground break-words">{installation.lastError}</p>
            </div>
          </div>
        )}

        {CHAT_APP_IDS.includes(manifest.id) && (
          <ChatAppSetup appId={manifest.id} teamsAppId={String(values.appId ?? '').trim()} />
        )}

        <div className="space-y-3.5">
          {manifest.settings.map((f) => (
            <SettingInput
              key={f.key}
              field={f}
              value={values[f.key]}
              secretSet={installation?.secretsSet.includes(f.key) ?? false}
              onChange={(v) => setValues((cur) => ({ ...cur, [f.key]: v }))}
            />
          ))}
          {manifest.settings.length === 0 && (
            <p className="text-muted-foreground text-[12.5px]">This app has no settings.</p>
          )}
        </div>

        {installation && CHAT_APP_IDS.includes(manifest.id) && (
          <ChatPeopleList installationId={installation.id} />
        )}

        {installation?.webhook && (
          <p
            className={cn(
              'text-[11.5px] leading-snug',
              installation.webhook.connected ? 'text-muted-foreground' : 'text-warning',
            )}
          >
            {installation.webhook.connected
              ? 'Live updates are connected.'
              : `Live updates aren’t connected. ${installation.webhook.error ?? 'Press Save to connect.'}`}
          </p>
        )}

        {installation && manifest.capabilities.includes('crm') && (
          <p className="text-muted-foreground text-[11.5px]">
            {installation.lastSyncAt
              ? `Last pulled changes ${formatDistanceToNow(new Date(installation.lastSyncAt), { addSuffix: true })}.`
              : 'Changes are pulled from the CRM every 15 minutes.'}
          </p>
        )}

        <DialogFooter className="flex-wrap gap-2 sm:justify-between">
          <div className="flex flex-wrap gap-2">
            {installed && (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!!busy}
                  onClick={() =>
                    run(
                      'test',
                      () => testApp(installation!.id),
                      (r) => toast.success((r as { message?: string }).message ?? 'Connected.'),
                    )
                  }
                >
                  {busy === 'test' && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                  Test connection
                </Button>
                {manifest.capabilities.includes('crm') && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!!busy}
                    onClick={() =>
                      run(
                        'sync',
                        () => syncAppNow(installation!.id),
                        () => {
                          toast.success('Pulled the latest changes.');
                          onChanged();
                        },
                      )
                    }
                  >
                    {busy === 'sync' && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                    Sync now
                  </Button>
                )}
                {item.source === 'remote' && (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={!!busy}
                    onClick={() =>
                      run(
                        'refresh',
                        () => refreshRemoteApp(installation!.id),
                        () => {
                          toast.success('Manifest refreshed.');
                          onChanged();
                        },
                      )
                    }
                  >
                    <RefreshCw className="mr-1.5 h-3.5 w-3.5" /> Refresh manifest
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-destructive"
                  disabled={!!busy}
                  onClick={() => {
                    if (
                      !confirm(
                        `Uninstall ${manifest.name}? Its settings and CRM links are deleted.`,
                      )
                    )
                      return;
                    void run(
                      'remove',
                      () => uninstallApp(installation!.id),
                      () => {
                        toast.success(`${manifest.name} uninstalled.`);
                        onChanged();
                        onOpenChange(false);
                      },
                    );
                  }}
                >
                  Uninstall
                </Button>
              </>
            )}
          </div>
          <Button
            size="sm"
            disabled={!!busy}
            onClick={() =>
              installed
                ? run(
                    'save',
                    () => saveAppSettings(installation!.id, values),
                    () => {
                      toast.success('Saved.');
                      onChanged();
                    },
                  )
                : run(
                    'install',
                    () => installApp({ pluginId: manifest.id, settings: values }),
                    () => {
                      toast.success(`${manifest.name} installed.`);
                      onChanged();
                      onOpenChange(false);
                    },
                  )
            }
          >
            {(busy === 'save' || busy === 'install') && (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            )}
            {installed ? 'Save' : 'Install'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function InstallFromUrl({
  onInstalled,
}: {
  onInstalled: (secret: string | undefined, id: string) => void;
}) {
  const [url, setUrl] = useState('');
  const [pending, start] = useTransition();
  return (
    <form
      className="flex gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const r = await installApp({ manifestUrl: url, settings: {} });
          if (!r.ok) toast.error(r.error);
          else {
            setUrl('');
            onInstalled(r.signingSecret, r.installationId);
          }
        });
      }}
    >
      <Input
        value={url}
        onChange={(e) => setUrl(e.target.value)}
        placeholder="https://your-app.example.com/comms"
        className="flex-1"
      />
      <Button
        type="submit"
        size="sm"
        variant="outline"
        disabled={pending || !url.trim()}
        className="h-9"
      >
        {pending ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : (
          <Plus className="mr-1 h-3.5 w-3.5" />
        )}
        Install
      </Button>
    </form>
  );
}

function AppRow({
  item,
  onOpen,
  onToggle,
}: {
  item: AppCatalogItem;
  onOpen: () => void;
  onToggle: (enabled: boolean) => void;
}) {
  const { manifest, installation } = item;
  return (
    <div className="flex items-start gap-2.5 rounded-lg border px-3 py-2.5">
      <AppIcon name={manifest.name} domain={manifest.domain} iconUrl={manifest.iconUrl} />
      <button type="button" onClick={onOpen} className="min-w-0 flex-1 text-left">
        <p className="flex items-center gap-2 text-sm font-medium">
          {manifest.name}
          {installation?.lastError && <AlertTriangle className="text-warning h-3.5 w-3.5" />}
        </p>
        <p className="text-muted-foreground mt-0.5 text-[11.5px] leading-snug">
          {manifest.description}
        </p>
        <p className="text-muted-foreground mt-1 text-[10.5px]">
          {manifest.capabilities.map((c) => CAPABILITY_LABEL[c] ?? c).join(' · ')}
        </p>
      </button>
      {installation ? (
        <Switch
          checked={installation.enabled}
          onCheckedChange={onToggle}
          aria-label={`${installation.enabled ? 'Disable' : 'Enable'} ${manifest.name}`}
        />
      ) : (
        <Button size="xs" variant="outline" onClick={onOpen}>
          Install
        </Button>
      )}
    </div>
  );
}

export function AppsTab() {
  const [items, setItems] = useState<AppCatalogItem[] | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [remoteSecret, setRemoteSecret] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setItems(await listApps());
    } catch (err) {
      toast.error((err as Error).message);
      setItems([]);
    }
  }, []);
  useEffect(() => void load(), [load]);

  const selected = items?.find((i) => i.manifest.id === selectedId) ?? null;
  const installed = (items ?? []).filter((i) => i.installation);
  const available = (items ?? []).filter((i) => !i.installation);
  const groups = Object.entries(
    available.reduce<Record<string, AppCatalogItem[]>>((acc, i) => {
      (acc[i.manifest.category] ??= []).push(i);
      return acc;
    }, {}),
  );

  async function toggle(item: AppCatalogItem, enabled: boolean) {
    const r = await setAppEnabled(item.installation!.id, enabled);
    if (!r.ok) toast.error(r.error);
    else toast.success(`${item.manifest.name} ${enabled ? 'enabled' : 'disabled'}.`);
    void load();
  }

  if (!items) {
    return (
      <div className="text-muted-foreground flex items-center gap-2 py-10 text-sm">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading apps…
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <p className="text-muted-foreground text-[12.5px] leading-relaxed">
        Apps are optional and nothing is on until you install it. Lookup apps add cards about the
        person to the conversation sidebar (and give the AI context); CRM apps keep contacts in sync
        both ways and log closed conversations to the timeline.
      </p>

      {remoteSecret && (
        <Card>
          <CardContent className="space-y-2 pt-5">
            <p className="text-sm font-medium">
              App installed. Copy its signing secret now: it is shown once.
            </p>
            <p className="text-muted-foreground text-[12px]">
              Set it as <code>COMMS_SECRET</code> on the app&apos;s server so it can verify requests
              from Comms.
            </p>
            <CopyValue value={remoteSecret} />
            <Button size="xs" variant="ghost" onClick={() => setRemoteSecret(null)}>
              Done
            </Button>
          </CardContent>
        </Card>
      )}

      {installed.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Installed</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-2 sm:grid-cols-2">
            {installed.map((i) => (
              <AppRow
                key={i.manifest.id}
                item={i}
                onOpen={() => setSelectedId(i.manifest.id)}
                onToggle={(v) => void toggle(i, v)}
              />
            ))}
          </CardContent>
        </Card>
      )}

      {groups.map(([category, apps]) => (
        <Card key={category}>
          <CardHeader>
            <CardTitle className="text-base">{CATEGORY_LABEL[category] ?? category}</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-2 sm:grid-cols-2">
            {apps.map((i) => (
              <AppRow
                key={i.manifest.id}
                item={i}
                onOpen={() => setSelectedId(i.manifest.id)}
                onToggle={() => {}}
              />
            ))}
          </CardContent>
        </Card>
      ))}

      <ConnectPanel />

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Link2 className="h-4 w-4" /> Install an app by URL
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-muted-foreground text-[12.5px] leading-relaxed">
            Anyone can build a Comms app with <code>@comms/plugin-sdk</code> and host it anywhere
            (Cloudflare Workers, Vercel, your own server). Paste its manifest URL to install it.
          </p>
          <InstallFromUrl
            onInstalled={(secret, _id) => {
              if (secret) setRemoteSecret(secret);
              toast.success('App installed. Open it to finish its settings.');
              void load();
            }}
          />
          <a
            href={DOCS_URL}
            target="_blank"
            rel="noreferrer"
            className="text-brand inline-flex items-center gap-1.5 text-[12.5px] hover:underline"
          >
            <BookOpen className="h-3.5 w-3.5" /> Build your own app
          </a>
        </CardContent>
      </Card>

      <AppDialog
        item={selected}
        open={selected !== null}
        onOpenChange={(o) => !o && setSelectedId(null)}
        onChanged={() => void load()}
      />
    </div>
  );
}
