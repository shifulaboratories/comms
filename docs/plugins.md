# Apps, CRM sync and the public API

Comms ships an **apps** layer: installable plugins that look people up in other
systems, sync contacts with a CRM, and react to events. Everything in this
document is **optional and off by default**: a fresh Comms has no app
installed, no webhook endpoint and no CRM connection, and the event bus queues
nothing for them until an admin turns one on.

- [What ships](#what-ships)
- [Installing an app](#installing-an-app)
- [Building your own app](#building-your-own-app)
- [CRM sync](#crm-sync)
- [REST API](#rest-api)
- [Webhooks](#webhooks)
- [For Comms contributors](#for-comms-contributors)

## What ships

| App        | Sidebar lookup                                    | CRM sync                                                 |
| ---------- | ------------------------------------------------- | -------------------------------------------------------- |
| Shopify    | Customer, order count, total spent, recent orders | —                                                        |
| Stripe     | Customer, subscriptions, recent payments, balance | —                                                        |
| HubSpot    | Contact, lifecycle stage, deals                   | Contacts both ways; closed conversations logged as notes |
| Salesforce | Contact or lead, opportunities                    | Contacts both ways; closed conversations logged as Tasks |
| Pipedrive  | Person, organisation, deals                       | People both ways; closed conversations logged as notes   |

Lookups match people by email and phone. Results show in the conversation
sidebar under **Apps**, are cached for two minutes, and are available to the
AI (see [For Comms contributors](#for-comms-contributors)).

## Installing an app

**Settings → Admin → Apps.** Pick an app, fill in its settings (credentials are
encrypted at rest with `APP_SECRET` and never sent back to the browser), and
click **Install**. Each installed app has a switch to turn it off without
losing its settings, **Test connection**, and **Uninstall**.

Where to get credentials:

- **Shopify**: Shopify admin → Settings → Apps and sales channels → Develop apps →
  create an app with `read_customers` and `read_orders`, install it, copy the
  Admin API access token (`shpat_…`).
- **Stripe**: Developers → API keys → **Create restricted key** with read access
  to Customers, Subscriptions and Charges (`rk_live_…`).
- **HubSpot**: Settings → Integrations → Private apps → scopes
  `crm.objects.contacts.read`, `crm.objects.contacts.write`,
  `crm.objects.deals.read` (add `crm.objects.notes.write` if your portal lists it).
- **Salesforce**: create a Connected App (or External Client App) with
  **Enable Client Credentials Flow** and a run-as user; use its consumer key and
  secret plus your My Domain URL.
- **Pipedrive**: Personal preferences → API → copy the token; the company
  domain is the `acme` in `acme.pipedrive.com`.

## Building your own app

Apps are written against [`@comms/plugin-sdk`](../packages/plugin-sdk), which
is MIT-licensed and has no dependencies. One definition runs two ways:

- **Remote** (any Comms, including hosted): the app runs on your server and
  Comms calls it over signed HTTPS. Install it by URL.
- **In-process** (self-hosted): Comms imports the module at boot.

### 1. Define it

```ts
import { definePlugin } from '@comms/plugin-sdk';

export default definePlugin({
  manifest: {
    id: 'acme-orders', // unique, lowercase, dashes
    name: 'Acme Orders',
    version: '1.0.0',
    description: 'Orders from the Acme back office.',
    category: 'commerce', // commerce | payments | crm | support | productivity | other
    capabilities: ['lookup'], // lookup | crm | events
    settings: [{ key: 'apiKey', label: 'API key', type: 'secret', required: true }],
  },

  async test(ctx) {
    return { ok: true, message: 'Connected.' };
  },

  async lookup(ctx, subject) {
    // subject: { contactId, name, company, emails[], phones[], conversationId }
    const res = await ctx.fetch(`https://api.acme.test/customers?email=${subject.emails[0]}`, {
      headers: { authorization: `Bearer ${ctx.settings.apiKey}` },
    });
    if (res.status === 404) return { cards: [] };
    const c = await res.json();
    return {
      cards: [
        {
          title: c.name,
          url: c.adminUrl,
          badge: { label: 'VIP', tone: 'success' },
          fields: [{ label: 'Lifetime value', value: c.ltv }],
          itemsTitle: 'Recent orders',
          items: c.orders.map((o) => ({ title: o.number, meta: o.total, href: o.url })),
        },
      ],
      summary: `VIP customer, ${c.orders.length} orders.`, // what the AI reads
    };
  },
});
```

`definePlugin` validates the manifest when the module loads, so mistakes fail
early with a readable list.

**The context** (`ctx`) gives every hook:

| Field          | What it is                                                           |
| -------------- | -------------------------------------------------------------------- |
| `ctx.settings` | The admin's settings for this installation, secrets decrypted        |
| `ctx.fetch`    | `fetch` with a timeout. Use it instead of the global                 |
| `ctx.storage`  | Per-installation key/value store with optional TTL (tokens, cursors) |
| `ctx.log`      | Structured logger                                                    |
| `ctx.appUrl`   | Public URL of the Comms instance, for links back                     |

**Cards** are data, not HTML: Comms renders them in its own style, so apps
look native and can't inject markup. A card has a title, subtitle, link, badge
(`neutral | success | warning | danger | info`), key/value `fields` and a short
list of `items`. Return `{ cards: [] }` when the person isn't found. Throw for
real failures: the sidebar shows "couldn't be reached" and the admin sees the
error on the app.

**Hooks by capability:**

| Capability | Hook(s)                                                                    |
| ---------- | -------------------------------------------------------------------------- |
| `lookup`   | `lookup(ctx, subject) → { cards, summary? }`                               |
| `crm`      | `crm.upsertContact`, `crm.logConversation`, `crm.pullContacts` (see below) |
| `events`   | `onEvent(ctx, event)` and `manifest.events: ['message.received', …]`       |

### 2a. Ship it remote (works with every Comms)

```ts
// Cloudflare Worker
import { createRemoteHandler } from '@comms/plugin-sdk';
import plugin from './plugin';

export default {
  fetch: (req: Request, env: { COMMS_SECRET: string }) =>
    createRemoteHandler(plugin, { secret: env.COMMS_SECRET })(req),
};
```

A `GET` on that URL returns the manifest, so the worker URL is also the
manifest URL. In Comms: **Settings → Admin → Apps → Install an app by URL**.
Comms shows a signing secret once; store it as `COMMS_SECRET`. Every request
Comms sends carries `Comms-Signature`, and `createRemoteHandler` rejects
anything unsigned, tampered with, or older than five minutes.

A complete example lives in [`examples/plugin-hello`](../examples/plugin-hello).

If you don't use `createRemoteHandler`, the protocol is a `POST` of JSON:

```jsonc
{ "type": "lookup", "settings": { … }, "subject": { … } }
// also: "test", "event", "crm.upsertContact", "crm.logConversation", "crm.pullContacts"
```

Answer with the hook's return value as JSON (any non-2xx is treated as an
error, with `{ "error": "message" }` shown to the admin).

### 2b. Ship it in-process (self-hosted)

Publish the module to npm (or keep it on disk) and list it in `COMMS_PLUGINS`,
comma-separated, on both the web and worker services:

```sh
COMMS_PLUGINS=comms-plugin-acme,/opt/comms-plugins/internal-tools.js
```

It then appears in the Apps catalogue like a built-in. `COMMS_PLUGINS` is
optional: leave it unset and nothing is loaded.

## CRM sync

A `crm` app implements three hooks; Comms does the orchestration:

```ts
crm: {
  // Find the person by email/phone, create them if missing.
  async upsertContact(ctx, subject) { return { externalId, url, created }; },
  // Put a conversation on their timeline (note, task, activity…).
  async logConversation(ctx, externalId, log) { /* log.messages[] */ },
  // Contacts changed since `cursor` (null on the first run).
  async pullContacts(ctx, cursor) { return { contacts, cursor: next, hasMore }; },
}
```

- **Comms → CRM.** When a conversation is **closed**, Comms upserts the contact
  in every enabled CRM, stores the link, and logs the messages exchanged since
  the last time that thread was logged (so close → reopen → close doesn't
  duplicate). Group chats are skipped. Agents can also click **Add to CRM** in
  the sidebar.
- **CRM → Comms.** Every 15 minutes the worker pulls contacts changed in each
  CRM and updates the matching Comms contacts' **name and company** (matched by
  email or the last 10 digits of a phone number). It never creates Comms
  contacts and never changes phone numbers, emails or notes. The first run
  looks back one day; it is for edits, not an import.
- Each built-in CRM has switches for creating contacts, logging conversations
  and pulling changes.

## REST API

`/api/v1` is the MCP server's toolset over plain HTTP. Authenticate with a
personal access token (**Settings → API & MCP → Advanced**):

```sh
curl -H "Authorization: Bearer $COMMS_TOKEN" https://comms.example.com/api/v1/conversations?assignee=me
```

Requests act as the token's owner, with their permissions, signature and audit
trail. `GET /api/v1` lists the routes and `GET /api/v1/openapi.json` is the
OpenAPI 3.1 document (no auth needed for either).

| Method | Path                                            | What it does                                               |
| ------ | ----------------------------------------------- | ---------------------------------------------------------- |
| GET    | `/me`                                           | The teammate this token acts as                            |
| GET    | `/inboxes`, `/teammates`, `/tags`, `/macros`    | Workspace lists                                            |
| GET    | `/conversations`                                | List (`status`, `assignee`, `tag`, `priority`, `limit`, …) |
| GET    | `/conversations/search?query=`                  | Full-text search                                           |
| POST   | `/conversations`                                | Message someone new (`address`, `body`)                    |
| GET    | `/conversations/:id`                            | Conversation + recent messages                             |
| PATCH  | `/conversations/:id`                            | `status`, `priority`, `assignee`, `snoozedUntil`           |
| POST   | `/conversations/:id/messages`                   | Send a reply (`body`, `scheduledFor`)                      |
| POST   | `/conversations/:id/notes`                      | Internal note (`body`)                                     |
| POST   | `/conversations/:id/tags`                       | `add[]`, `remove[]`                                        |
| POST   | `/conversations/:id/macros`                     | Apply a macro (`macroId`, `send`)                          |
| GET    | `/conversations/:id/apps`, `/contacts/:id/apps` | Connected-app lookups                                      |
| \*     | `/webhooks…`                                    | Manage webhook endpoints (admins)                          |

Errors are `{ "error": { "status": 400, "message": "…" } }`.

## Webhooks

**Settings → API & MCP → Webhooks** (admins), or `POST /api/v1/webhooks`.
Comms POSTs JSON to your URL for these events:

| Event                  | When                                                                         |
| ---------------------- | ---------------------------------------------------------------------------- |
| `message.received`     | A customer sent a message                                                    |
| `message.sent`         | A teammate, macro or the API sent one                                        |
| `conversation.created` | A new conversation started                                                   |
| `conversation.updated` | Status, priority, assignee or tags changed (`data.changes` has before/after) |
| `conversation.closed`  | A conversation was closed                                                    |

```jsonc
{
  "id": "evt_…",            // de-duplicate retries on this
  "type": "message.received",
  "createdAt": "2026-11-29T20:00:00.000Z",
  "data": { "conversation": { … , "contact": { … } }, "message": { … } }
}
```

Every delivery is signed: `Comms-Signature: t=<unix>,v1=<hex HMAC-SHA256 of "<t>.<raw body>">`
with the endpoint's `whsec_…` secret (shown once; rotate any time).

```ts
import { verifySignature } from '@comms/plugin-sdk';
const raw = await req.text();
if (
  !(await verifySignature(
    process.env.COMMS_WEBHOOK_SECRET!,
    raw,
    req.headers.get('comms-signature'),
  ))
) {
  return new Response('bad signature', { status: 401 });
}
```

Failed deliveries (non-2xx, timeout after 10 s) retry with exponential backoff
for about 40 minutes. After 25 consecutive failed events the endpoint is paused
and shown as such; switching it back on resumes delivery.

## For Comms contributors

The runtime lives in [`packages/plugins`](../packages/plugins). Entry points
for other features:

```ts
import { appContextForContact, lookupContact, crmLinksForContact } from '@comms/plugins';

// Plain text for a prompt; '' when no app is installed or nothing matched.
const fromApps = await appContextForContact(contactId);
if (fromApps) system += `\n\nWhat connected apps know about this person:\n${fromApps}`;

// Structured cards, per app.
const lookups = await lookupContact(contactId);
```

The MCP server exposes the same thing as the `lookup_customer` tool.

How events flow: `publishEvent` (core/realtime) forwards `message.created`,
`conversation.created` and `conversation.updated` to the `comms-integrations`
queue **only while `comms:integrations:active` is set**, which the runtime
keeps in step with "is any app enabled or any webhook live". The worker turns
them into public events (`toPublicEvents`), then fans out to webhook
endpoints, `events` apps and, on close, CRM logging.

Tables: `plugin_installations`, `plugin_links`, `plugin_storage`,
`webhook_endpoints`, `webhook_deliveries` (migration `0018_plugins`).
