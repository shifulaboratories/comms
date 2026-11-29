'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Loader2, RefreshCw, Trash2, KeyRound } from 'lucide-react';
import { NETWORKS } from '@comms/core/channels';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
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
import { relativeTime } from '@/lib/format';
import {
  connectBridgedAccount,
  setBridgedNetworks,
  testBridgedConnection,
  updateBridgedToken,
} from '@/server/actions/channels';
import { disconnect } from '@/server/actions/connections';

/** A small coloured network chip, e.g. "WhatsApp". */
export function NetworkDot({ color }: { color: string }) {
  return (
    <span
      aria-hidden
      className="inline-block h-2 w-2 shrink-0 rounded-full"
      style={{ backgroundColor: color }}
    />
  );
}

/**
 * Entry point for the optional bridged networks. Collapsed to one line so an
 * iMessage-only team never has to think about it.
 */
export function BridgedChannelsIntro() {
  return (
    <div className="rounded-xl border p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <p className="text-[15px] font-medium">More messaging apps</p>
            <Badge variant="outline" size="sm">
              Optional
            </Badge>
          </div>
          <p className="text-muted-foreground mt-1 max-w-xl text-[13px] leading-relaxed">
            Bring WhatsApp, Instagram, Messenger, Signal, Telegram, SMS and more into the same inbox
            through Beeper&apos;s open-source bridges. Each app stays off until you switch it on.
          </p>
          <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
            {NETWORKS.slice(0, 6).map((n) => (
              <span key={n.id} className="text-muted-foreground flex items-center gap-1.5 text-xs">
                <NetworkDot color={n.color} />
                {n.label}
              </span>
            ))}
          </div>
        </div>
        <ConnectBridgedAccount />
      </div>
    </div>
  );
}

export function ConnectBridgedAccount() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [mode, setMode] = useState<'password' | 'token'>('password');
  const [form, setForm] = useState({
    name: 'Other apps',
    homeserverUrl: '',
    username: '',
    password: '',
    accessToken: '',
  });
  const [networks, setNetworks] = useState<string[]>([]);

  const update = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [key]: e.target.value }));

  function submit(e: React.FormEvent) {
    e.preventDefault();
    start(async () => {
      const res = await connectBridgedAccount({
        name: form.name,
        homeserverUrl: form.homeserverUrl,
        ...(mode === 'token'
          ? { accessToken: form.accessToken }
          : { username: form.username, password: form.password }),
        networks,
      });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success(
        networks.length
          ? `Connected as ${res.userId}. Chats will start appearing shortly.`
          : `Connected as ${res.userId}. Switch on the apps you want below.`,
      );
      setOpen(false);
      router.refresh();
    });
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline">Set up</Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <form onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>Connect other messaging apps</DialogTitle>
            <DialogDescription>
              Sign in to the Matrix account your bridges are logged in to: your own homeserver
              running the mautrix bridges, or a Beeper account. Comms reads bridged chats from it
              and replies through it.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label htmlFor="b-name">Inbox name</Label>
              <Input id="b-name" value={form.name} onChange={update('name')} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="b-hs">Homeserver</Label>
              <Input
                id="b-hs"
                value={form.homeserverUrl}
                onChange={update('homeserverUrl')}
                placeholder="https://matrix.example.com"
                required
              />
            </div>
            <div className="bg-secondary flex gap-1 rounded-lg p-1 text-xs">
              {(['password', 'token'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMode(m)}
                  className={`flex-1 rounded-md px-2 py-1 ${
                    mode === m ? 'bg-background font-medium shadow-sm' : 'text-muted-foreground'
                  }`}
                >
                  {m === 'password' ? 'Username & password' : 'Access token'}
                </button>
              ))}
            </div>
            {mode === 'password' ? (
              <>
                <div className="space-y-2">
                  <Label htmlFor="b-user">Username</Label>
                  <Input
                    id="b-user"
                    value={form.username}
                    onChange={update('username')}
                    placeholder="@comms:example.com"
                    required
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="b-pass">Password</Label>
                  <Input
                    id="b-pass"
                    type="password"
                    value={form.password}
                    onChange={update('password')}
                    required
                  />
                </div>
              </>
            ) : (
              <div className="space-y-2">
                <Label htmlFor="b-token">Access token</Label>
                <Input
                  id="b-token"
                  type="password"
                  value={form.accessToken}
                  onChange={update('accessToken')}
                  placeholder="syt_…"
                  required
                />
                <p className="text-muted-foreground text-xs">
                  Stored encrypted. Use a token from a dedicated device so you can revoke it on its
                  own.
                </p>
              </div>
            )}
            <div className="space-y-2">
              <Label>Apps to bring in</Label>
              <p className="text-muted-foreground text-xs">
                All off by default. You can change this any time.
              </p>
              <NetworkToggles value={networks} onChange={setNetworks} />
            </div>
          </div>
          <DialogFooter>
            <Button type="submit" disabled={pending}>
              {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Connect
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function NetworkToggles({
  value,
  onChange,
  detected,
  disabled,
}: {
  value: string[];
  onChange: (next: string[]) => void;
  detected?: string[];
  disabled?: boolean;
}) {
  const on = new Set(value);
  const seen = new Set(detected ?? []);
  return (
    <div className="grid gap-1.5 sm:grid-cols-2">
      {NETWORKS.map((n) => (
        <label
          key={n.id}
          className="flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm"
        >
          <NetworkDot color={n.color} />
          <span className="min-w-0 flex-1 truncate">{n.label}</span>
          {detected && seen.has(n.id) && (
            <span className="text-muted-foreground text-[11px]">bridge found</span>
          )}
          <Switch
            checked={on.has(n.id)}
            disabled={disabled}
            onCheckedChange={(checked) =>
              onChange(checked ? [...value, n.id] : value.filter((v) => v !== n.id))
            }
          />
        </label>
      ))}
    </div>
  );
}

export interface BridgedConnectionView {
  id: string;
  serverUrl: string;
  status: string;
  userId: string | null;
  lastError: string | null;
  lastSyncedAt: Date | null;
  enabledNetworks: string[];
  detectedNetworks: string[];
}

export function BridgedAccountCard({ connection }: { connection: BridgedConnectionView }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [networks, setNetworks] = useState(connection.enabledNetworks);
  const [tokenOpen, setTokenOpen] = useState(false);
  const [token, setToken] = useState('');
  const connected = connection.status === 'connected';

  function saveNetworks(next: string[]) {
    setNetworks(next);
    start(async () => {
      const res = await setBridgedNetworks({ connectionId: connection.id, networks: next });
      if (!res.ok) toast.error(res.error ?? 'Could not save');
      router.refresh();
    });
  }

  return (
    <div className="rounded-xl border p-4">
      <div className="min-w-0">
        <p className="truncate font-mono text-[13px]">
          {connection.userId ?? connection.serverUrl}
        </p>
        <p className="text-muted-foreground truncate text-xs">{connection.serverUrl}</p>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <Badge
            variant={
              connected
                ? 'soft-success'
                : connection.status === 'pending'
                  ? 'secondary'
                  : 'soft-danger'
            }
            size="sm"
            className="capitalize"
          >
            {connection.status === 'pending' ? 'Starting' : connection.status}
          </Badge>
          {connection.lastSyncedAt && (
            <Badge variant="outline" size="sm">
              Synced {relativeTime(connection.lastSyncedAt)}
            </Badge>
          )}
        </div>
        {connection.lastError && (
          <p className="text-destructive mt-2 text-xs">{connection.lastError}</p>
        )}
      </div>

      <div className="mt-4 space-y-2">
        <p className="text-sm font-medium">Apps in this inbox</p>
        {networks.length === 0 && (
          <p className="text-muted-foreground text-xs">
            Nothing is switched on yet, so no chats are being imported.
          </p>
        )}
        <NetworkToggles
          value={networks}
          onChange={saveNetworks}
          detected={connection.detectedNetworks}
          disabled={pending}
        />
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const res = await testBridgedConnection(connection.id);
              if (res.ok) toast.success('Connection healthy');
              else toast.error(res.error ?? 'Connection failed');
              router.refresh();
            })
          }
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Test
        </Button>
        <Button size="sm" variant="outline" disabled={pending} onClick={() => setTokenOpen(true)}>
          <KeyRound className="h-3.5 w-3.5" />
          Replace token
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={pending}
          onClick={() =>
            start(async () => {
              await disconnect(connection.id);
              toast.success('Disconnected. Conversation history is kept.');
              router.refresh();
            })
          }
        >
          <Trash2 className="h-3.5 w-3.5" />
          Disconnect
        </Button>
      </div>

      <Dialog open={tokenOpen} onOpenChange={setTokenOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Replace access token</DialogTitle>
            <DialogDescription>
              Paste a new token for {connection.userId ?? 'this account'}. History and settings are
              kept.
            </DialogDescription>
          </DialogHeader>
          <Input
            type="password"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="syt_…"
          />
          <DialogFooter>
            <Button
              disabled={pending || !token.trim()}
              onClick={() =>
                start(async () => {
                  const res = await updateBridgedToken({
                    connectionId: connection.id,
                    accessToken: token,
                  });
                  if (!res.ok) {
                    toast.error(res.error ?? 'Could not update the token');
                    return;
                  }
                  toast.success('Token updated');
                  setTokenOpen(false);
                  setToken('');
                  router.refresh();
                })
              }
            >
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
