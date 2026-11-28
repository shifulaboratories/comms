import { headers } from 'next/headers';
import { loadConfig } from '@comms/core';
import { requireDbUser } from '@/lib/session';
import { listMyApiTokens } from '@/server/actions/api-tokens';
import { ApiTokensPanel } from '@/components/settings/api-tokens-panel';

export const dynamic = 'force-dynamic';

/**
 * The public base URL for the snippets. The configured URL wins; when it is
 * only the localhost fallback (nothing set, not on Railway), the host the
 * browser actually reached us on is a better guess — a Mac Mini on the LAN or
 * behind a tunnel is reachable at that address, not at localhost.
 */
async function baseUrl(): Promise<string> {
  const configured = loadConfig().appUrl;
  if (!/\/\/(localhost|127\.0\.0\.1)(:|$)/.test(configured)) return configured;
  const h = await headers();
  const host = h.get('x-forwarded-host') ?? h.get('host');
  if (!host) return configured;
  const proto = h.get('x-forwarded-proto') ?? (host.startsWith('localhost') ? 'http' : 'https');
  return `${proto}://${host}`;
}

export default async function ApiSettingsPage() {
  await requireDbUser();
  const [tokens, url] = await Promise.all([listMyApiTokens(), baseUrl()]);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold">API &amp; MCP</h2>
        <p className="text-muted-foreground text-sm">
          Connect Claude, Cursor or any MCP-capable agent to Comms. It can read the inbox, reply,
          leave notes, tag, assign and close conversations, as you.
        </p>
      </div>
      <ApiTokensPanel tokens={tokens} mcpUrl={`${url}/api/mcp`} />
    </div>
  );
}
