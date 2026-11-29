import { requireDbUser } from '@/lib/session';
import { listMyApiTokens } from '@/server/actions/api-tokens';
import { listConnectedApps } from '@/server/actions/oauth';
import { publicBaseUrl } from '@/server/public-url';
import { ApiTokensPanel } from '@/components/settings/api-tokens-panel';
import { ConnectAssistants } from '@/components/settings/connect-assistants';

export const dynamic = 'force-dynamic';

export default async function ApiSettingsPage() {
  await requireDbUser();
  const [tokens, apps, base] = await Promise.all([
    listMyApiTokens(),
    listConnectedApps(),
    publicBaseUrl(),
  ]);
  const mcpUrl = `${base}/api/mcp`;

  return (
    <div className="space-y-8">
      <div>
        <h2 className="text-lg font-semibold">AI assistants &amp; MCP</h2>
        <p className="text-muted-foreground text-sm">
          Let Claude, ChatGPT or Cursor work your inbox: read conversations, reply, leave notes,
          tag, assign and close, as you. Pick an app, sign in, click Allow. No keys to copy.
        </p>
      </div>
      <ConnectAssistants mcpUrl={mcpUrl} apps={apps} />
      <details className="group rounded-xl border">
        <summary className="cursor-pointer select-none list-none px-4 py-3 text-sm font-medium">
          <span className="text-muted-foreground mr-1 inline-block transition-transform group-open:rotate-90">
            ›
          </span>
          Advanced: personal access tokens
          <span className="text-muted-foreground ml-2 font-normal">
            for scripts and clients without sign-in support
          </span>
        </summary>
        <div className="border-t p-4">
          <ApiTokensPanel tokens={tokens} mcpUrl={mcpUrl} />
        </div>
      </details>
    </div>
  );
}
