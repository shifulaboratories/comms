# Comms documentation

Comms is the shared team inbox for your business iMessage number. Customers text one number;
everyone on your team answers from the same inbox, with tickets, owners, internal notes, macros
and AI that works the inbox like a teammate. It is open source and runs on the Mac you already
have.

![The Comms inbox: a list of customer conversations, an open iMessage thread with an internal note, and the ticket panel](assets/readme/inbox-light.png)

## Start here

| If you want to…                                     | Read                                                                                                           |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Set Comms up on the office Mac and invite the team  | [Set up Comms](setup.md), about ten minutes, no Terminal                                                       |
| Know which file to download                         | [Downloads and installers](installers.md)                                                                      |
| Run it in the cloud instead                         | [Choose where it runs](hosting.md), then [Railway](railway.md) or [Cloudflare](../deploy/cloudflare/README.md) |
| Connect iMessage, or fix a connection               | [iMessage and BlueBubbles](bluebubbles.md)                                                                     |
| Let Claude, ChatGPT or Cursor work the inbox        | [Claude, ChatGPT and MCP](mcp.md)                                                                              |
| Script Comms or get events in your own systems      | [REST API and webhooks](api.md)                                                                                |
| See customers' orders and CRM records next to chats | [Apps and CRM integrations](plugins.md)                                                                        |
| Answer texts from GoHighLevel, HubSpot or Zendesk   | [GoHighLevel](gohighlevel.md), [HubSpot](hubspot-inbox.md), [Zendesk](zendesk.md)                              |
| Answer customers from Slack or Microsoft Teams      | [Slack and Microsoft Teams](slack-teams.md)                                                                    |
| Update to a new version                             | [Updates](updates.md)                                                                                          |
| Fix something that stopped working                  | [Troubleshooting](troubleshooting.md)                                                                          |

## How Comms fits together

```
 Customers ⇄ iMessage ⇄ BlueBubbles ⇄ Comms ──── your team: Comms Desktop, a browser, a phone
             └───────── the office Mac ─────────┘          └── Claude, ChatGPT, scripts (MCP, API)
```

- **One Mac sends and receives iMessages.** iMessage only works on a Mac, so one Mac signed in to
  your business Apple ID runs [BlueBubbles](bluebubbles.md), a free app that lets Comms read and
  send messages.
- **Comms itself usually runs on that same Mac.** The **Comms for Mac** app bundles the database,
  the queue and the server, so there is no hosting bill. It can also run on
  [Railway, Cloudflare or any Docker host](hosting.md) and reach the Mac over the internet.
- **Everyone else connects to it.** Teammates install **Comms Desktop** (Windows, Mac or Linux)
  or open the team link in a browser. Nobody else installs a server.

## What you need

- A Mac that can stay on (a Mac mini is ideal), macOS 13 or later.
- The Apple ID (phone number or email) your customers already text.
- That's it. AI, email sign-in, remote access, other messaging apps and integrations are all
  optional and switched on later from inside the app.

## Get help

Something not covered here? Check [Troubleshooting](troubleshooting.md), then
[open an issue](https://github.com/shifulaboratories/comms/issues) on GitHub.
