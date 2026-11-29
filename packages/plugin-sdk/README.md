# @comms/plugin-sdk

Build apps for [Comms](https://github.com/shifulaboratories/comms): sidebar
lookups, two-way CRM sync and event handlers. MIT-licensed, zero dependencies,
runs on Node, Cloudflare Workers, Deno, Bun and Vercel Edge.

```ts
import { definePlugin, createRemoteHandler } from '@comms/plugin-sdk';

const plugin = definePlugin({
  manifest: {
    id: 'acme-orders',
    name: 'Acme Orders',
    version: '1.0.0',
    description: 'Orders from the Acme back office.',
    category: 'commerce',
    capabilities: ['lookup'],
    settings: [{ key: 'apiKey', label: 'API key', type: 'secret', required: true }],
  },
  async lookup(ctx, subject) {
    return { cards: [{ title: `Hello ${subject.name}` }] };
  },
});

// Serve it anywhere; install it in Comms by URL.
export default {
  fetch: (req, env) => createRemoteHandler(plugin, { secret: env.COMMS_SECRET })(req),
};
```

Also exported: `verifySignature` / `signPayload` for Comms webhooks, and every
type (`CommsEvent`, `Card`, `Subject`, `CrmSync`, …).

Full guide: [docs/plugins.md](../../docs/plugins.md).
