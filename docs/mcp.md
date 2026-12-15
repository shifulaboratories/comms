# Claude, ChatGPT and MCP

Comms is an [MCP](https://modelcontextprotocol.io) server out of the box, at `/api/mcp` on your
own Comms. Connect Claude, ChatGPT, Cursor or any MCP client and it can work the inbox as a
teammate: triage, tag, assign, draft and reply. It acts as you: your permissions, your name and
signature on anything it sends.

No API keys to copy. Open **Settings → API & MCP**, pick your app, click **Allow**.

![Settings, AI assistants and MCP: one-click buttons for Claude, ChatGPT, Cursor and VS Code, plus a Claude Code command](assets/readme/mcp-settings.png)

> [!NOTE]
> Claude and ChatGPT reach your Comms from the internet, so it needs a public **https** address.
> On the office Mac, turn on **Remote access** in the Mac app's settings: a free Cloudflare link,
> or a permanent address on your own domain. Railway and Cloudflare hosting are https already.

## Connect your app

| App                   | How                                                                                                         |
| --------------------- | ----------------------------------------------------------------------------------------------------------- |
| Claude (web, desktop) | **Connect Claude** copies your URL and opens Claude's connectors page: Add custom connector, paste, Connect |
| ChatGPT               | **Connect ChatGPT** copies the URL and opens ChatGPT's connector settings: create, paste, Connect           |
| Cursor, VS Code       | One click: **Add to Cursor** or **Add to VS Code** installs it, then sign in when it asks                   |
| Claude Code           | `claude mcp add --transport http comms https://your-comms.example.com/api/mcp`                              |
| Anything else         | Give it `https://your-comms.example.com/api/mcp`; clients that support MCP auth sign in on their own        |

Then approve it on Comms' consent screen:

![The consent screen: Claude wants to use Comms on your behalf, with Cancel and Allow](assets/readme/mcp-consent.png)

## Choose what it may do

You pick a level when you connect, and can change it later without reconnecting.

| Level           | The app can…                                                                                                                                                 |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Full access** | Everything you can do, including replying to customers                                                                                                       |
| **Drafts only** | Read, triage, tag, assign, add notes and write drafts, but never send. Its replies wait for a person to press Send. The safe way to let an AI work the inbox |
| **Read only**   | Look, change nothing. Good for reports and briefings                                                                                                         |

The level is enforced on the server, in the same actions the app uses, so the MCP server, the
[REST API](api.md) and anything added later all obey it.

## Tools

| Tool                                                    | What it does                                                                               |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `inbox_overview`                                        | What needs doing: yours, unassigned, unread and waiting, snoozed, your drafts              |
| `list_conversations`                                    | The inbox, filtered by status, assignee, inbox, priority, tag, unread, SLA breach          |
| `search_conversations`                                  | Full-text search over messages, contacts, numbers and titles, optionally by status         |
| `get_conversation`                                      | Ticket state, contact, tags and recent messages (internal notes flagged)                   |
| `get_messages`                                          | Page back through older history                                                            |
| `send_reply`                                            | Message the customer over iMessage (respects STOP, the undo window, scheduling)            |
| `cancel_message`                                        | Stop a scheduled reply, or one still in its undo window                                    |
| `draft_reply`                                           | Leave a reply in the composer for a person to send, optionally shared for approval         |
| `list_drafts`, `send_shared_draft`                      | Your drafts and the team's shared ones; approve and send a shared draft                    |
| `add_internal_note`                                     | Private note for teammates, with @mention notifications                                    |
| `react_to_message`                                      | Send or remove an iMessage tapback (👍 ❤️ 😂 ‼️ ❓ 👎)                                     |
| `update_conversation`                                   | Status, priority, assignee, snooze                                                         |
| `bulk_update_conversations`                             | The same change on up to 100 conversations                                                 |
| `mark_conversation`                                     | Mark read or unread, mute, pin                                                             |
| `set_follow_up`                                         | Bring a thread back if the customer hasn't replied by a time ("friday 10am" works)         |
| `list_scheduled`                                        | Scheduled replies, follow-ups and snoozes, soonest first                                   |
| `tag_conversation`                                      | Add or remove tags by name (can create new ones, with permission)                          |
| `list_macros`, `apply_macro`                            | Find a macro; run its actions and send its text (or draft it, on a drafts-only connection) |
| `start_conversation`                                    | Text a new number or email                                                                 |
| `find_contacts`                                         | Find people by name, company, phone (any format) or email                                  |
| `get_contact`, `update_contact`                         | A person's details, facts and conversations; name them, add notes or facts                 |
| `lookup_customer`                                       | What [connected apps](plugins.md) (Shopify, Stripe, CRMs) know about the person            |
| `get_report`                                            | Volume, response times, SLA, CSAT, AI share and per-teammate numbers (needs View reports)  |
| `list_inboxes`, `list_tags`, `list_teammates`, `whoami` | Lookups                                                                                    |

Every tool that takes a conversation also accepts its ticket number, like `#1042`.

Tools that would message a customer are hidden from drafts-only and read-only connections.

## Prompts

Comms also ships ready-made prompts that show up in your AI app's prompt menu:

- **Catch me up**: what happened in the inbox and what needs you, in a short briefing.
- **Triage the inbox**: sort unassigned conversations: tag, prioritise, assign or close the noise.
- **Draft replies for me**: drafts for conversations waiting on you. Nothing is sent.
- **Summarize a conversation**: one thread and the customer behind it.
- **How is the team doing?**: response times, SLA, CSAT and AI share, with what changed and what to fix.

## Personal access tokens

Scripts and clients without MCP sign-in can use a personal access token from the **Advanced**
section of **Settings → API & MCP**:

```
Authorization: Bearer comms_pat_…
```

Tokens take the same three levels. The same token works for the [REST API](api.md).

## How it works

The endpoint is stateless Streamable HTTP (plain JSON responses), so it works the same on the
office Mac, Railway and Cloudflare. Under the hood Comms is a standard OAuth 2.1 authorization
server: discovery, dynamic client registration, client ID metadata documents, PKCE and rotating
refresh tokens. Disconnect an app, or revoke a token, from **Settings → API & MCP**.

## If it doesn't connect

- **Claude or ChatGPT says it can't reach the server.** The URL must be public `https`. A
  `http://office-mac.local` address only works on the office network: turn on Remote access.
- **The quick link stopped working.** Cloudflare quick links change when the Mac restarts. Use a
  permanent address on your own domain, or reconnect with the new link.
- **It connected but can't send.** Check its level: drafts-only and read-only connections can't
  message customers.
