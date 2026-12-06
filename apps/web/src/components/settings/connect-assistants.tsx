'use client';

import { useState, useTransition } from 'react';
import { toast } from 'sonner';
import { AlertTriangle, Check, Copy, ExternalLink, Plug, Terminal, Unplug } from 'lucide-react';
import { formatDistanceToNow } from 'date-fns';
import { Button } from '@/components/ui/button';
import { disconnectApp, setConnectedAppAccess, type ConnectedApp } from '@/server/actions/oauth';
import { AccessSelect } from './access-select';
import { cn } from '@/lib/utils';

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function CopyChip({ value, label }: { value: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={async () => {
        if (await copy(value)) {
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        }
      }}
    >
      {done ? <Check className="mr-1.5 h-3.5 w-3.5" /> : <Copy className="mr-1.5 h-3.5 w-3.5" />}
      {done ? 'Copied' : (label ?? 'Copy')}
    </Button>
  );
}

interface Target {
  id: string;
  name: string;
  blurb: string;
  mark: React.ReactNode;
  /** One-line "what happens next", shown after the click. */
  next: string;
  action: { label: string; href: string; copyUrl: boolean };
}

const Mark = ({ children, className }: { children: React.ReactNode; className: string }) => (
  <div
    className={cn(
      'flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-[15px] font-semibold text-white',
      className,
    )}
  >
    {children}
  </div>
);

/**
 * "Connect your AI" — the whole MCP setup, reduced to one button per app.
 *
 * Claude and ChatGPT add remote connectors from their own settings and have
 * no pre-fill link, so their button copies the URL and opens the right page;
 * the rest (sign-in, consent, tokens) is OAuth and needs nothing from you.
 * Cursor and VS Code accept install links, so theirs are true one-click.
 */
export function ConnectAssistants({
  mcpUrl,
  apps: initial,
}: {
  mcpUrl: string;
  apps: ConnectedApp[];
}) {
  const [apps, setApps] = useState(initial);
  const [opened, setOpened] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const publicHttps = mcpUrl.startsWith('https://') && !/\/\/(localhost|127\.)/.test(mcpUrl);

  const cursorLink =
    'cursor://anysphere.cursor-deeplink/mcp/install?name=comms&config=' +
    encodeURIComponent(btoa(JSON.stringify({ url: mcpUrl })));
  const vscodeLink =
    'vscode:mcp/install?' +
    encodeURIComponent(JSON.stringify({ name: 'comms', type: 'http', url: mcpUrl }));

  const targets: Target[] = [
    {
      id: 'claude',
      name: 'Claude',
      blurb: 'claude.ai, Claude Desktop and mobile',
      mark: <Mark className="bg-[#d97757]">C</Mark>,
      next: 'URL copied. In Claude, click "Add custom connector", paste, then Connect and Allow.',
      action: {
        label: 'Connect Claude',
        href: 'https://claude.ai/customize/connectors',
        copyUrl: true,
      },
    },
    {
      id: 'chatgpt',
      name: 'ChatGPT',
      blurb: 'Connectors (developer mode)',
      mark: <Mark className="bg-[#0a0a0a]">G</Mark>,
      next: 'URL copied. In ChatGPT settings, create a connector, paste the URL, choose OAuth, then Allow.',
      action: {
        label: 'Connect ChatGPT',
        href: 'https://chatgpt.com/#settings/Connectors',
        copyUrl: true,
      },
    },
    {
      id: 'cursor',
      name: 'Cursor',
      blurb: 'One click, opens Cursor',
      mark: <Mark className="bg-[#18181b]">⌘</Mark>,
      next: 'Cursor will ask to install, then sign you in here.',
      action: { label: 'Add to Cursor', href: cursorLink, copyUrl: false },
    },
    {
      id: 'vscode',
      name: 'VS Code',
      blurb: 'One click, opens VS Code',
      mark: <Mark className="bg-[#2563eb]">{'{ }'}</Mark>,
      next: 'VS Code will ask to install, then sign you in here.',
      action: { label: 'Add to VS Code', href: vscodeLink, copyUrl: false },
    },
  ];

  const claudeCode = `claude mcp add --transport http comms ${mcpUrl}`;

  return (
    <div className="space-y-6">
      {!publicHttps && (
        <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/40 bg-amber-500/5 p-3 text-[12.5px] leading-relaxed">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <p>
            Claude and ChatGPT connect from the internet, so they need a public{' '}
            <span className="font-medium">https</span> address. This instance is at{' '}
            <code className="font-mono">{mcpUrl.replace('/api/mcp', '')}</code>. On a Mac Mini, put
            it behind a Cloudflare Tunnel. Cursor, VS Code and Claude Code on this network work as
            is.
          </p>
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        {targets.map((t) => (
          <div key={t.id} className="flex flex-col gap-3 rounded-xl border p-4">
            <div className="flex items-center gap-3">
              {t.mark}
              <div className="min-w-0">
                <p className="font-medium">{t.name}</p>
                <p className="text-muted-foreground truncate text-xs">{t.blurb}</p>
              </div>
            </div>
            <Button
              asChild
              className="w-full"
              onClick={async () => {
                if (t.action.copyUrl) await copy(mcpUrl);
                setOpened(t.id);
              }}
            >
              <a
                href={t.action.href}
                target={t.action.copyUrl ? '_blank' : undefined}
                rel="noreferrer"
              >
                <Plug className="mr-2 h-4 w-4" />
                {t.action.label}
                {t.action.copyUrl && <ExternalLink className="ml-1.5 h-3.5 w-3.5 opacity-70" />}
              </a>
            </Button>
            {opened === t.id && (
              <p className="text-muted-foreground text-[12px] leading-relaxed">{t.next}</p>
            )}
          </div>
        ))}
      </div>

      <div className="space-y-2 rounded-xl border p-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Terminal className="h-4 w-4" />
            <p className="text-[13px] font-medium">Claude Code</p>
          </div>
          <CopyChip value={claudeCode} label="Copy command" />
        </div>
        <code className="bg-secondary/50 block overflow-x-auto whitespace-nowrap rounded-lg px-3 py-2 font-mono text-[12px]">
          {claudeCode}
        </code>
      </div>

      <div className="flex items-center justify-between gap-3 rounded-xl border p-4">
        <div className="min-w-0">
          <p className="text-[13px] font-medium">Any other MCP client</p>
          <code className="text-muted-foreground block truncate font-mono text-[12px]">
            {mcpUrl}
          </code>
        </div>
        <CopyChip value={mcpUrl} label="Copy URL" />
      </div>

      <section className="space-y-2">
        <p className="text-[13px] font-medium">Connected apps</p>
        {apps.length === 0 ? (
          <p className="text-muted-foreground rounded-xl border border-dashed p-4 text-center text-sm">
            Nothing connected yet. Apps you allow show up here.
          </p>
        ) : (
          <div className="divide-y rounded-xl border">
            {apps.map((a) => (
              <div key={a.id} className="flex items-center justify-between gap-3 p-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{a.name}</p>
                  <p className="text-muted-foreground text-xs">
                    Connected {formatDistanceToNow(new Date(a.createdAt), { addSuffix: true })} ·{' '}
                    {a.lastUsedAt
                      ? `last used ${formatDistanceToNow(new Date(a.lastUsedAt), { addSuffix: true })}`
                      : 'not used yet'}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <AccessSelect
                    value={a.access}
                    disabled={pending}
                    onChange={(access) =>
                      start(async () => {
                        const res = await setConnectedAppAccess(a.id, access);
                        if (!res.ok) return void toast.error(res.error);
                        setApps((all) => all.map((x) => (x.id === a.id ? { ...x, access } : x)));
                        toast.success(
                          `${a.name} now has ${access === 'full' ? 'full access' : access === 'drafts' ? 'drafts-only access' : 'read-only access'}`,
                        );
                      })
                    }
                  />
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={pending}
                    onClick={() =>
                      start(async () => {
                        const res = await disconnectApp(a.id);
                        if (!res.ok) return void toast.error(res.error);
                        setApps((all) => all.filter((x) => x.id !== a.id));
                        toast.success(`Disconnected ${a.name}`);
                      })
                    }
                  >
                    <Unplug className="mr-1.5 h-3.5 w-3.5" />
                    Disconnect
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
