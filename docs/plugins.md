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
- [REST API and webhooks](#rest-api-and-webhooks)
- [For Comms contributors](#for-comms-contributors)

## What ships

| App        | Sidebar lookup                                    | CRM sync                                                         |
| ---------- | ------------------------------------------------- | ---------------------------------------------------------------- |
| Shopify    | Customer, order count, total spent, recent orders | —                                                                |
| Stripe     | Customer, subscriptions, recent payments, balance | —                                                                |
| HubSpot    | Contact, lifecycle stage, deals                   | Contacts both ways; closed conversations logged as text messages |
| Salesforce | Contact or lead, opportunities                    | Contacts both ways; closed conversations logged as Tasks         |
| Pipedrive  | Person, organisation, deals                       | People both ways; closed conversations logged as notes           |
| Attio      | Person, company, deals                            | People both ways; closed conversations logged as notes           |

Teams that answer from another inbox can connect [GoHighLevel](gohighlevel.md),
[HubSpot's inbox](connect.md#hubspot) or [Zendesk](zendesk.md) instead.

**Slack** and **Microsoft Teams** are apps too, of a different kind: conversations appear in a
channel and the team answers from there. See [Slack and Microsoft Teams](slack-teams.md).

Some apps also work from the reply box and in the conversation itself:

| App                                   | In a reply                       | In the conversation                                               |
| ------------------------------------- | -------------------------------- | ----------------------------------------------------------------- |
| [Calendly](calendly.md)               | Booking link                     | Bookings, reschedules and cancellations; optional reminder text   |
| [Cal.com](calcom.md)                  | Booking link                     | The same as Calendly                                              |
| [Google Calendar](google-calendar.md) | Hides busy times in Offer times  | —                                                                 |
| [Stripe](stripe.md)                   | Payment link                     | When a payment link is paid (switch, off by default)              |
| [Shopify](shopify.md)                 | Ready-to-pay cart, discount code | New, shipped, cancelled, refunded orders (switch, off by default) |

Lookups match people by email and phone. Results show in the conversation
sidebar under **Apps**, are cached for two minutes, and are available to the
AI (see [For Comms contributors](#for-comms-contributors)).

## Installing an app

**Settings → Admin → Apps.** Pick an app, fill in its settings (credentials are
encrypted at rest with `APP_SECRET` and never sent back to the browser), and
click **Install**. Each installed app has a switch to turn it off without
losing its settings, **Test connection**, and **Uninstall**.

Where to get credentials:

- **Calendly**, **Cal.com**, **Google Calendar**, **Stripe** and **Shopify**:
  each has its own page, linked above.
- **HubSpot**: Development → Keys → Service keys → scopes
  `crm.objects.contacts.read`, `crm.objects.contacts.write`,
  `crm.objects.deals.read`. See [HubSpot](hubspot.md).
- **Salesforce**: create a Connected App (or External Client App) with
  **Enable Client Credentials Flow** and a run-as user; use its consumer key and
  secret plus your My Domain URL.
- **Pipedrive**: Personal preferences → API → copy the token; the company
  domain is the `acme` in `acme.pipedrive.com`.
- **Attio**: Workspace settings → Developers → New access token. See [Attio](attio.md).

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
    capabilities: ['lookup'], // lookup | crm | events | actions | webhooks | calendar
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

| Capability | Hook(s)                                                                        |
| ---------- | ------------------------------------------------------------------------------ |
| `lookup`   | `lookup(ctx, subject) → { cards, summary? }`                                   |
| `crm`      | `crm.upsertContact`, `crm.logConversation`, `crm.pullContacts` (see below)     |
| `events`   | `onEvent(ctx, event)` and `manifest.events: ['message.received', …]`           |
| `actions`  | `runAction(ctx, request)` and `manifest.actions: [{ id, label, placement }]`   |
| `webhooks` | `webhooks.connect`, `verify`, `handle` (in-process apps only, see below)       |
| `calendar` | `busy(ctx, { from, to, userEmail }) → [{ start, end }]` (in-process apps only) |

**Actions** add buttons. `placement: 'composer'` puts one in the reply box's
**Apps** menu; `placement: 'conversation'` lists it under **Actions** in the
conversation sidebar. Declare `inputs` (same shape as settings fields, no
secrets) and Comms asks for them before running:

```ts
manifest: {
  // …
  capabilities: ['actions'],
  actions: [
    {
      id: 'payment-link',
      label: 'Send payment link',
      placement: 'composer',
      inputs: [{ key: 'amount', label: 'Amount', type: 'number', required: true }],
    },
  ],
},
async runAction(ctx, { actionId, subject, conversationId, input, user }) {
  const url = await createLink(ctx, input.amount as number);
  return { insertText: `Here's your payment link: ${url}`, toast: 'Link created' };
},
```

An action returns any of `insertText` (put in the composer for a person to
review and send; an action never texts a customer by itself), `note`
(added to the thread as an internal note), `cards` (shown in the result) and
`toast` (a one-line confirmation). Actions time out after 15 seconds.

Throw `ActionInputError` when the person typed something that can't work ("Enter
an amount, like 120"). They see the message, and the app isn't marked as failing.

**Webhooks** bring things that happen at the vendor into the conversation:

```ts
webhooks: {
  // Optional: return false while the admin has them switched off.
  enabled: (ctx) => ctx.settings.orderUpdates === true,
  // Register `url` with the vendor. Return { signingSecret } if the vendor picks its own.
  async connect(ctx, { url, secret }) { … },
  async disconnect(ctx) { … },
  // Anyone can call the URL, so check the vendor's signature here.
  verify: (ctx, req, secret) => …,
  // Say what happened. Runs in the worker, and is retried if it throws.
  async handle(ctx, req) {
    return [{ dedupeKey: 'order:42:paid', key: 'order:42', emails: ['ada@acme.com'], text: 'Order #42 was paid' }];
  },
},
```

Each update finds its conversation by the `ref` an action stored, by an earlier
update with the same `key`, or by `emails` and `phones`. Its `text` becomes a
line in the timeline that only the team sees. An update with a `dedupeKey` Comms
has seen before is dropped.

An update can also carry a `reminder`: a text sent to the customer at a set
time, visible and cancellable in the conversation until then. This is the only
way an app texts a customer by itself, so keep it behind a setting that is off
by default.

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
// also: "test", "event", "action", "crm.upsertContact", "crm.logConversation", "crm.pullContacts"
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
  looks back one day; it is for edits, not an import. Comms remembers what the
  CRM last said, so a name corrected in Comms stays until it is edited in the CRM.
- **CRMs that can't list changes.** An in-process app can implement
  `getContacts(ctx, externalIds)` instead of `pullContacts`: return the current
  state of those records and Comms works out what changed. It covers people
  already linked to a CRM record.
- Each built-in CRM has switches for creating contacts, logging conversations
  and pulling changes.

## REST API and webhooks

The REST API and outgoing webhooks have their own page: [REST API and webhooks](api.md).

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

Incoming app webhooks arrive at `/api/apps/<installation>/webhook`
(`inbound.ts`): the web app checks the signature and queues them, and the worker
applies them. The worker also registers them again every 15 minutes if the
public address changed or the last try failed.

The MCP server exposes the same thing as the `lookup_customer` tool.

How events flow: `publishEvent` (core/realtime) forwards `message.created`,
`message.updated`, `conversation.created` and `conversation.updated` (and
`signalContactChange` forwards contact edits) to the `comms-integrations`
queue **only while `comms:integrations:active` is set**, which the runtime
keeps in step with "is any app enabled or any webhook live". The worker turns
them into public events (`toPublicEvents`), then fans out to webhook
endpoints, `events` apps and, on close, CRM logging.

Tables: `plugin_installations`, `plugin_links`, `plugin_storage`,
`webhook_endpoints`, `webhook_deliveries` (migration `0018_plugins`;
`0025_hook_subscriptions` adds `source` and `owner_token_id` for REST hooks).
