# REST API and webhooks

Everything an AI assistant can do over [MCP](mcp.md), scripts can do over plain HTTP, and Comms can
tell your own systems what happened as it happens. Both are **optional and off by default**: no
endpoint receives anything until an admin adds one.

## REST API

`/api/v1` is the MCP server's toolset over plain HTTP. Authenticate with a personal access token
from **Settings → API & MCP → Advanced**:

```sh
curl -H "Authorization: Bearer $COMMS_TOKEN" https://comms.example.com/api/v1/conversations?assignee=me
```

Requests act as the token's owner, with their permissions, signature and audit trail. Tokens take
the same [access levels](mcp.md#choose-what-it-may-do) as AI connections: **Full access**,
**Drafts only** (never messages a customer) or **Read only**. The level is enforced on the server,
so a read-only token can't change anything whatever route it calls.

`GET /api/v1` lists the routes and `GET /api/v1/openapi.json` is the OpenAPI 3.1 document (no
auth needed for either). Point Postman, Insomnia or a code generator at it.

### Routes

| Method        | Path                                            | What it does                                               |
| ------------- | ----------------------------------------------- | ---------------------------------------------------------- |
| GET           | `/me`                                           | The teammate this token acts as                            |
| GET           | `/inboxes`                                      | Inboxes (one per number)                                   |
| GET           | `/teammates`, `/tags`, `/macros`                | Workspace lists                                            |
| GET           | `/overview`                                     | Counts of what needs doing                                 |
| GET           | `/conversations`                                | List (`status`, `assignee`, `tag`, `priority`, `limit`, …) |
| GET           | `/conversations/search?query=`                  | Full-text search                                           |
| POST          | `/conversations`                                | Message someone new (`address`, `body`)                    |
| POST          | `/conversations/bulk`                           | Status, priority, assignee or snooze on many conversations |
| GET           | `/conversations/:id`                            | A conversation and its recent messages                     |
| PATCH         | `/conversations/:id`                            | `status`, `priority`, `assignee`, `snoozedUntil`           |
| POST          | `/conversations/:id/messages`                   | Send a reply (`body`, `scheduledFor`)                      |
| POST          | `/conversations/:id/draft`                      | Save a reply as a draft for a person to send               |
| POST          | `/conversations/:id/follow-up`                  | Bring it back if the customer hasn't replied by a time     |
| POST          | `/conversations/:id/notes`                      | Internal note (`body`)                                     |
| POST          | `/conversations/:id/tags`                       | `add[]`, `remove[]`                                        |
| POST          | `/conversations/:id/macros`                     | Apply a macro (`macroId`, `send`)                          |
| GET           | `/contacts/:id`                                 | A contact                                                  |
| PATCH         | `/contacts/:id`                                 | Name a contact, set company or notes, remember a fact      |
| GET           | `/conversations/:id/apps`, `/contacts/:id/apps` | What [connected apps](plugins.md) know about the person    |
| GET, POST     | `/webhooks`                                     | List or create webhook endpoints (admins)                  |
| PATCH, DELETE | `/webhooks/:id`                                 | Update or delete an endpoint (admins)                      |
| POST          | `/webhooks/:id/test`                            | Send a signed test event (admins)                          |
| POST          | `/webhooks/:id/rotate-secret`                   | Rotate the signing secret (admins)                         |
| GET           | `/webhooks/:id/deliveries`                      | Recent delivery attempts (admins)                          |

Errors are `{ "error": { "status": 400, "message": "…" } }`.

### Examples

Reply to a conversation:

```sh
curl -X POST https://comms.example.com/api/v1/conversations/$ID/messages \
  -H "Authorization: Bearer $COMMS_TOKEN" -H "Content-Type: application/json" \
  -d '{"body": "Your order shipped today."}'
```

Close it:

```sh
curl -X PATCH https://comms.example.com/api/v1/conversations/$ID \
  -H "Authorization: Bearer $COMMS_TOKEN" -H "Content-Type: application/json" \
  -d '{"status": "closed"}'
```

## Webhooks

**Settings → API & MCP → Webhooks** (admins), or `POST /api/v1/webhooks`.
Comms POSTs JSON to your URL for these events:

| Event                   | When                                                                         |
| ----------------------- | ---------------------------------------------------------------------------- |
| `message.received`      | A customer sent a message                                                    |
| `message.sent`          | A teammate, macro or the API sent one                                        |
| `message.failed`        | An outbound message couldn't be delivered (`data.message.error` says why)    |
| `note.created`          | A teammate added an internal note                                            |
| `conversation.created`  | A new conversation started                                                   |
| `conversation.updated`  | Status, priority, assignee or tags changed (`data.changes` has before/after) |
| `conversation.closed`   | A conversation was closed                                                    |
| `conversation.assigned` | The assignee changed (`data.changes.assignee`; `to` is null when unassigned) |
| `conversation.tagged`   | Tags were added (`data.changes.tags.added` lists them)                       |
| `contact.created`       | Comms met a new person (a first message, or someone you texted first)        |
| `contact.updated`       | A teammate edited a contact's name, company, notes or fields                 |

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

## Subscriptions for automation tools (REST hooks)

Ready-made apps for these tools are described in [Zapier, Make and n8n](automation.md).

Zapier, Make and n8n use instant triggers: they subscribe a URL when a Zap,
scenario or workflow is switched on, and unsubscribe when it's switched off.
Comms supports that directly, with an **admin's** API token (read-only is
enough):

| Route                                   | What it does                                                      |
| --------------------------------------- | ----------------------------------------------------------------- |
| `POST /api/v1/hooks`                    | `{ "url", "event" (or "events"), "source": "zapier" }` → `{ id }` |
| `DELETE /api/v1/hooks/:id`              | Unsubscribe (only the token that subscribed can)                  |
| `GET /api/v1/hooks`                     | The subscriptions this token made                                 |
| `GET /api/v1/hooks/sample?event=<type>` | Up to three recent real events of that type, for field mapping    |

A subscription is a webhook endpoint underneath: same signing, same retries,
and it appears in **Settings → API & MCP → Webhooks** labelled with its tool.
It is removed automatically when the receiver answers `410 Gone` (the Zap was
deleted) or when the token that made it is revoked.
