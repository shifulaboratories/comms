import {
  signPayload,
  SIGNATURE_HEADER,
  type CommsPlugin,
  type PluginManifest,
  type RemoteRequest,
} from '@comms/plugin-sdk';

/**
 * A `CommsPlugin` whose hooks are HTTPS calls to the author's server. Each
 * request is signed with the per-installation secret; the author verifies it
 * with `verifySignature` (or just uses `createRemoteHandler`).
 */
export function remotePlugin(
  manifest: PluginManifest,
  signingSecret: string,
  opts: { fetch?: typeof fetch; appUrl?: string | null; timeoutMs?: number } = {},
): CommsPlugin {
  const url = manifest.remote?.url;
  if (!url) throw new Error(`Remote plugin ${manifest.id} has no endpoint.`);
  const f = opts.fetch ?? fetch;

  async function send<T>(body: RemoteRequest): Promise<T> {
    const raw = JSON.stringify(body);
    const res = await f(url!, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        [SIGNATURE_HEADER]: await signPayload(signingSecret, raw),
        'comms-plugin-id': manifest.id,
        ...(opts.appUrl ? { 'comms-app-url': opts.appUrl } : {}),
      },
      body: raw,
      signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000),
    });
    const text = await res.text();
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      /* not JSON */
    }
    if (!res.ok) {
      const msg =
        (parsed as { error?: string } | null)?.error ?? text.slice(0, 200) ?? res.statusText;
      throw new Error(`${manifest.name} ${res.status}: ${msg}`);
    }
    return parsed as T;
  }

  const caps = manifest.capabilities;
  return {
    manifest,
    test: (ctx) => send({ type: 'test', settings: ctx.settings }),
    lookup: caps.includes('lookup')
      ? (ctx, subject) => send({ type: 'lookup', settings: ctx.settings, subject })
      : undefined,
    onEvent: caps.includes('events')
      ? async (ctx, event) => {
          await send({ type: 'event', settings: ctx.settings, event });
        }
      : undefined,
    runAction: caps.includes('actions')
      ? (ctx, request) => send({ type: 'action', settings: ctx.settings, request })
      : undefined,
    crm: caps.includes('crm')
      ? {
          upsertContact: (ctx, subject) =>
            send({ type: 'crm.upsertContact', settings: ctx.settings, subject }),
          logConversation: async (ctx, externalId, log) => {
            await send({ type: 'crm.logConversation', settings: ctx.settings, externalId, log });
          },
          pullContacts: (ctx, cursor) =>
            send({ type: 'crm.pullContacts', settings: ctx.settings, cursor }),
        }
      : undefined,
  };
}
