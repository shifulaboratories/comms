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
