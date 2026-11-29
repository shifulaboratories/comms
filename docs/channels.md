# Other messaging apps (WhatsApp, Signal, Instagram, …)

Comms is built around iMessage, but it can also bring **WhatsApp, Instagram, Messenger,
Signal, Telegram, SMS/RCS, LinkedIn, Discord, Slack and X** into the same inbox. It does
this through Beeper's open-source [mautrix bridges](https://github.com/mautrix), which
connect each network to a [Matrix](https://matrix.org) account. Comms signs in to that
account and reads and replies to the bridged chats.

**This is entirely optional.** Nothing runs, polls or shows up until an admin connects an
account, and even then **every app is off** until it is switched on.

## How it fits together

```
WhatsApp ─┐                                        ┌─ Comms worker (sync loop)
Signal ───┼── mautrix bridges ── Matrix account ───┤
Instagram ┘   (Beeper or self-hosted)              └─ Comms web (replies, reactions)
```

- Each bridged chat is a Matrix room. The bridge marks it with an `m.bridge` state event,
  which tells Comms which network it belongs to.
- The worker long-polls Matrix `/sync` (no webhook, no public URL needed). With several
  worker replicas, a Redis lease makes sure exactly one of them syncs each account.
- Conversations land in one "Other apps" inbox and are tagged with their network, so the
  inbox list shows a small **WhatsApp** / **Signal** label. Contacts are shared: a WhatsApp
  number and an iMessage number for the same phone become the same person.
- Replies, attachments, reactions, typing and read receipts go back through Matrix and the
  bridge delivers them. Send failures reported by the bridge show up on the message.
- Everything after a message is stored (SLAs, automations, AI drafts, auto-assign) runs on
  the same code path as iMessage.

## Set it up

1. **Get a Matrix account with bridges logged in.** Either:
   - **Self-hosted** (recommended for teams): run a homeserver such as
     [Synapse](https://element-hq.github.io/synapse/) or
     [conduwuit](https://conduwuit.puppyirl.gay/) plus the bridges you want, e.g.
     `mautrix-whatsapp`, `mautrix-signal`, `mautrix-meta` (Instagram/Messenger),
     `mautrix-telegram`, `mautrix-gmessages` (SMS/RCS via Google Messages). Log each bridge in
     from a Matrix client by messaging its bot (`login`). Beeper's
     [bridge-manager](https://github.com/beeper/bridge-manager) (`bbctl`) can run the bridges
     for you.
   - **A Beeper account**: works for chats that aren't end-to-end encrypted (see below).
2. In Comms go to **Settings → Inboxes & Channels → More messaging apps → Set up**.
3. Enter the homeserver URL and either a username + password (Comms logs in as its own
   device) or an access token.
4. Switch on the apps you want. You can change this any time from the inbox's card; turning
   an app on pulls in its recent history.

A dedicated Matrix account for Comms is best, so the team inbox doesn't include anyone's
personal chats.

## Limits

- **End-to-end encrypted rooms can't be read yet.** Comms doesn't run a Matrix crypto stack.
  Self-hosted bridges create unencrypted rooms when `encryption.default` is `false` (the
  mautrix default). If Comms sees encrypted rooms it says so on the account's card.
- **New chats start from the phone.** Bridges create a room when a chat starts on the
  network; Comms replies in existing chats but doesn't start new ones yet.
- Media is downloaded into your configured object storage like iMessage attachments.

## Adding another provider

Channel providers are listed in `packages/core/src/channels/providers.ts` and networks in
`packages/core/src/channels/networks.ts`. The Matrix provider is the worked example:

| Piece                                                 | Where                                                                                              |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Client for the transport                              | `packages/core/src/matrix/client.ts`                                                               |
| Pure event → Comms translation (unit tested)          | `packages/core/src/matrix/events.ts`                                                               |
| Receiving (sync loop → inbound queue)                 | `apps/worker/src/lib/matrix-sync.ts`                                                               |
| Ingest (reuses `ensureConversation` + `finishIngest`) | `apps/worker/src/lib/ingest-bridged.ts`                                                            |
| Sending                                               | `sendViaMatrix` in `apps/worker/src/processors/outbound.ts`                                        |
| Attachments                                           | `storeMatrixAttachment` in `apps/worker/src/processors/attachments.ts`                             |
| Settings UI and actions                               | `apps/web/src/components/settings/bridged-accounts.tsx`, `apps/web/src/server/actions/channels.ts` |

A new provider needs a value in the `channel_provider` enum (and new networks in
`channel_type`), which means a migration.
