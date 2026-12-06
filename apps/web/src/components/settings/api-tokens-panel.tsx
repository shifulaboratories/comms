'use client';

import { useState, useTransition } from 'react';
import { toast } from 'sonner';
import { Check, Copy, KeyRound, Loader2, Trash2 } from 'lucide-react';
import { formatDistanceToNow } from 'date-fns';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  createApiToken,
  revokeApiToken,
  setApiTokenAccess,
  type ApiTokenRow,
} from '@/server/actions/api-tokens';
import type { Access } from '@/lib/access';
import { AccessSelect } from './access-select';
import { cn } from '@/lib/utils';

function CopyButton({ value, label = 'Copy' }: { value: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={async () => {
        await navigator.clipboard.writeText(value);
        setDone(true);
        setTimeout(() => setDone(false), 1500);
      }}
    >
      {done ? <Check className="mr-1.5 h-3.5 w-3.5" /> : <Copy className="mr-1.5 h-3.5 w-3.5" />}
      {done ? 'Copied' : label}
    </Button>
  );
}

function Snippet({ title, code }: { title: string; code: string }) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[13px] font-medium">{title}</p>
        <CopyButton value={code} />
      </div>
      <pre className="bg-secondary/50 overflow-x-auto rounded-lg border p-3 font-mono text-[12px] leading-relaxed">
        {code}
      </pre>
    </div>
  );
}

type Client = 'claude-code' | 'json' | 'curl';

/**
 * Personal API tokens plus copy-paste setup for MCP clients. The token is
 * shown once, right after it's made, and dropped straight into every snippet
 * so connecting Claude is a single paste.
 */
export function ApiTokensPanel({
  tokens: initial,
  mcpUrl,
}: {
  tokens: ApiTokenRow[];
  mcpUrl: string;
}) {
  const [tokens, setTokens] = useState(initial);
  const [name, setName] = useState('');
  const [access, setAccess] = useState<Access>('full');
  const [fresh, setFresh] = useState<string | null>(null);
  const [client, setClient] = useState<Client>('claude-code');
  const [pending, start] = useTransition();

  const shown = fresh ?? 'comms_pat_YOUR_TOKEN';
  const snippets: Record<Client, { label: string; title: string; code: string }> = {
    'claude-code': {
      label: 'Claude Code',
      title: 'Run in a terminal',
      code: `claude mcp add --transport http comms ${mcpUrl} \\\n  --header "Authorization: Bearer ${shown}"`,
    },
    json: {
      label: 'Claude Desktop · Cursor · others',
      title: 'Add to the client’s MCP config (mcp.json / claude_desktop_config.json)',
      code: JSON.stringify(
        {
          mcpServers: {
            comms: {
              type: 'http',
              url: mcpUrl,
              headers: { Authorization: `Bearer ${shown}` },
            },
          },
        },
        null,
        2,
      ),
    },
    curl: {
      label: 'Test with curl',
      title: 'List the tools this server offers',
      code: `curl -s ${mcpUrl} \\\n  -H "Authorization: Bearer ${shown}" \\\n  -H "Content-Type: application/json" \\\n  -H "Accept: application/json, text/event-stream" \\\n  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'`,
    },
  };

  return (
    <div className="space-y-6">
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          start(async () => {
            const res = await createApiToken(name, access);
            if (!res.ok) return void toast.error(res.error);
            setTokens((t) => [res.row, ...t]);
            setFresh(res.token);
            setName('');
          });
        }}
      >
        <Label htmlFor="token-name">New token</Label>
        <div className="flex gap-2">
          <Input
            id="token-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Claude Desktop"
            maxLength={60}
          />
          <AccessSelect value={access} onChange={setAccess} className="h-9" />
          <Button type="submit" disabled={pending || !name.trim()}>
            {pending ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <KeyRound className="mr-2 h-4 w-4" />
            )}
            Create token
          </Button>
        </div>
        <p className="text-muted-foreground text-xs">
          A token acts as you: same permissions, and replies it sends carry your name and signature.
          Pick Drafts only to let an AI prepare replies that a person sends, or Read only for
          reporting.
        </p>
      </form>

      {fresh && (
        <section className="space-y-2 rounded-xl border border-amber-500/40 bg-amber-500/5 p-4">
          <p className="text-[13px] font-medium">
            Copy your token now. You won&apos;t be able to see it again.
          </p>
          <div className="flex items-center gap-2">
            <code className="bg-background min-w-0 flex-1 truncate rounded-lg px-3 py-2 font-mono text-[12.5px]">
              {fresh}
            </code>
            <CopyButton value={fresh} />
          </div>
          <p className="text-muted-foreground text-xs">
            It&apos;s already filled into the setup snippets below.
          </p>
        </section>
      )}

      <section className="space-y-3">
        <div className="flex flex-wrap gap-1.5">
          {(Object.keys(snippets) as Client[]).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => setClient(k)}
              className={cn(
                'rounded-full border px-3 py-1 text-[12.5px] transition-colors',
                client === k
                  ? 'border-foreground bg-foreground text-background'
                  : 'hover:bg-accent',
              )}
            >
              {snippets[k].label}
            </button>
          ))}
        </div>
        <Snippet title={snippets[client].title} code={snippets[client].code} />
      </section>

      <section className="space-y-2">
        <p className="text-[13px] font-medium">Your tokens</p>
        {tokens.length === 0 ? (
          <p className="text-muted-foreground rounded-xl border border-dashed p-4 text-center text-sm">
            No tokens yet.
          </p>
        ) : (
          <div className="divide-y rounded-xl border">
            {tokens.map((t) => (
              <div key={t.id} className="flex items-center justify-between gap-3 p-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{t.name}</p>
                  <p className="text-muted-foreground text-xs">
                    <span className="font-mono">{t.prefix}…</span> · created{' '}
                    {formatDistanceToNow(new Date(t.createdAt), { addSuffix: true })} ·{' '}
                    {t.lastUsedAt
                      ? `last used ${formatDistanceToNow(new Date(t.lastUsedAt), { addSuffix: true })}`
                      : 'never used'}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <AccessSelect
                    value={t.access}
                    disabled={pending}
                    onChange={(next) =>
                      start(async () => {
                        const res = await setApiTokenAccess(t.id, next);
                        if (!res.ok) return void toast.error(res.error);
                        setTokens((all) =>
                          all.map((x) => (x.id === t.id ? { ...x, access: next } : x)),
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
                        const res = await revokeApiToken(t.id);
                        if (!res.ok) return void toast.error(res.error);
                        setTokens((all) => all.filter((x) => x.id !== t.id));
                        toast.success(`Revoked "${t.name}"`);
                      })
                    }
                  >
                    <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                    Revoke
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
