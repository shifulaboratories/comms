# iMessage and BlueBubbles

Comms sends and receives iMessages through [BlueBubbles](https://bluebubbles.app), a free,
open-source server app that runs on a Mac signed in to Messages.

```
 iPhone/Mac  ⇄  iMessage  ⇄  BlueBubbles server (your Mac)  ⇄  Comms  ⇄  your team
```

1. BlueBubbles runs on a Mac signed in to iMessage. Comms for Mac installs it for you.
2. You connect it once in **Settings → Inboxes**. Comms checks the connection, detects the
   Private API (reactions, typing, edits), registers its webhook and imports recent history.
3. New messages arrive by webhook. Replies are queued and sent one at a time per conversation, so
   several agents replying at once never collide.

## On the office Mac (one click)

When Comms runs on the same Mac (with [Comms for Mac](installers.md#comms-for-mac-the-server)),
there is nothing to type:

1. In the Mac app's **BlueBubbles** screen, click **Install BlueBubbles**. Comms downloads and
   opens it.
2. In BlueBubbles, turn on **Full Disk Access** when it asks, and choose any server password. You
   don't need to remember it: Comms reads it.
3. After you create your admin account, Comms shows **BlueBubbles is ready on this Mac**. Click
   **Connect**: everything is filled in, and your iMessage history appears in the inbox.

![Connect your iMessage: BlueBubbles is ready on this Mac](assets/readme/one-click-connect.png)

On the same Mac, BlueBubbles' webhooks go to `http://localhost`, so messages never leave the Mac.
If Comms can't read the password, it asks you to type it.

## A cloud-hosted Comms

When Comms runs on Railway, Cloudflare or another server, it reaches the Mac over the internet.
**Settings → Inboxes → Connect BlueBubbles** walks you through it:

1. Install [BlueBubbles Server](https://github.com/BlueBubblesApp/bluebubbles-server/releases/latest)
   on the Mac and grant it Full Disk Access.
2. **Choose a password** in BlueBubbles. This is a new password you invent, not your Apple ID
   password. Make it long: anyone with it and the address could read and send your messages.
3. **Turn on its web address.** In BlueBubbles' connection settings pick a proxy service.
   Cloudflare is the default and works fine. Copy the `https://` address it shows.
4. Paste the address and password into Comms.

> [!WARNING]
> With BlueBubbles' Cloudflare option, **the address changes every time BlueBubbles restarts**.
> Messages stop until Comms has the new one: on the connection's card in **Settings → Inboxes**,
> click **Update server URL** and paste it.
> For an address that never changes, use a named Cloudflare Tunnel, ngrok or zrok with a fixed
> domain, or your own domain.

Comms needs a public URL of its own too, so BlueBubbles can send webhooks to it. Comms picks it up
from the address you open it at; check or change it in **Settings → Admin → Config → Public
address**. (`APP_URL` in the environment still works and always wins.)

## The connection card

Each connected Mac has a card in **Settings → Inboxes** with:

| Button                  | What it does                                                                        |
| ----------------------- | ----------------------------------------------------------------------------------- |
| **Test**                | Pings BlueBubbles and shows whether the connection is healthy                       |
| **Re-register webhook** | Tells BlueBubbles where to send new messages again. Use it after Comms' URL changes |
| **Sync contacts**       | Pulls names from the Mac's Contacts; they appear within a minute                    |
| **Update server URL**   | For when BlueBubbles' address changed                                               |
| **Disconnect**          | Removes the connection                                                              |

## Private API features

Turn on the BlueBubbles **Private API** (see BlueBubbles' own
[documentation](https://docs.bluebubbles.app)) for reactions, typing indicators, edit and unsend,
and read receipts. Comms detects it when you connect. Without it, Comms falls back to basic
sending and receiving by itself.

## Backup Macs and failover (optional)

One Mac per number is all you need. If you can't afford replies stalling when that Mac sleeps,
loses Wi-Fi or restarts, add a second one under **Settings → Inboxes → Add a backup Mac**:

- **Same number (seamless).** Sign the second Mac in to the same Apple ID and run BlueBubbles on
  it. Comms checks every Mac each minute; when the primary misses three checks, replies go out
  through the backup and the customer sees the same number. Once the primary is back it takes
  over again.
- **Different numbers (a pool).** Add a Mac on another number to the same inbox. Each conversation
  stays on the number the customer texted. If that number is offline, replies wait for it, unless
  you turn on **Reply from another number when one is offline**, which sends one-to-one replies
  from a number that's up. Group chats never move.

Each Mac can be named, paused, or made primary from its card. Admins get an in-app notification
when a Mac goes offline or recovers. Paste a Slack or Discord incoming-webhook URL under
**Outage alerts** to get the same message in a channel.

## Keeping the Mac reachable

Messages only flow while the Mac is on and BlueBubbles is running:

- Keep the Mac awake and set it to start after a power failure. Comms for Mac's **Stay on**
  screen does both.
- Turn on **automatic login** (System Settings → Users & Groups) so a restart never waits at the
  login screen.
- Keep Messages signed in with the shared Apple ID.

If messages stop, see [Troubleshooting](troubleshooting.md#messages-stopped-arriving).
