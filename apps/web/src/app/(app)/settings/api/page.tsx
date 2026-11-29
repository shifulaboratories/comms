import { can, requireDbUser } from '@/lib/session';
import { listWebhookEndpoints } from '@comms/plugins';
import { listMyApiTokens } from '@/server/actions/api-tokens';
import { listConnectedApps } from '@/server/actions/oauth';
import { publicBaseUrl } from '@/server/public-url';
import { ApiTokensPanel } from '@/components/settings/api-tokens-panel';
import { ConnectAssistants } from '@/components/settings/connect-assistants';
import { WebhooksPanel } from '@/components/settings/webhooks-panel';

export const dynamic = 'force-dynamic';

export default async function ApiSettingsPage() {
  const me = await requireDbUser();
  const isAdmin = can(me, 'system.admin');
  const [tokens, apps, base] = await Promise.all([
    listMyApiTokens(),
    listConnectedApps(),
    publicBaseUrl(),
  ]);
  const webhooks = isAdmin ? await listWebhookEndpoints() : [];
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

      <div className="space-y-3">
        <div>
          <h2 className="text-lg font-semibold">REST API</h2>
          <p className="text-muted-foreground text-sm">
            Everything the MCP server can do, as plain HTTP. Send a personal access token as{' '}
            <code>Authorization: Bearer …</code>; requests act as you, with your permissions.
          </p>
        </div>
        <pre className="bg-secondary/50 overflow-x-auto rounded-lg border p-3 font-mono text-[12px] leading-relaxed">
          {`curl -H "Authorization: Bearer $COMMS_TOKEN" \\\n  ${base}/api/v1/conversations?assignee=me`}
        </pre>
        <p className="text-muted-foreground text-[12.5px]">
          Reference:{' '}
          <a className="text-brand hover:underline" href={`${base}/api/v1/openapi.json`} target="_blank" rel="noreferrer">
            OpenAPI document
          </a>
        </p>
      </div>

      {isAdmin && (
        <div className="space-y-3">
          <div>
            <h2 className="text-lg font-semibold">Webhooks</h2>
            <p className="text-muted-foreground text-sm">
              Comms POSTs signed JSON to your endpoint when messages arrive or conversations change.
              Failed deliveries retry with backoff for about 40 minutes.
            </p>
          </div>
          <WebhooksPanel initial={webhooks} />
        </div>
      )}
    </div>
  );
}
