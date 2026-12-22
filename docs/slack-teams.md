# Slack and Microsoft Teams

Work customer conversations from the chat tool your team already has open. A new conversation
appears as a post in a channel you choose, later messages follow in its thread, and a reply in the
thread is texted to the customer.

Both are optional and off until an admin installs them in **Settings → Admin → Apps**.

- [What you can do](#what-you-can-do)
- [Set up Slack](#set-up-slack)
- [Set up Microsoft Teams](#set-up-microsoft-teams)
- [Who can reply](#who-can-reply)
- [Good to know](#good-to-know)
- [Troubleshooting](#troubleshooting)

## What you can do

| In the channel             | What happens in Comms                                                  |
| -------------------------- | ---------------------------------------------------------------------- |
| Reply in the thread        | The customer gets it, sent as you, with your signature and undo window |
| Start a reply with `//`    | Nothing. It stays between you and your team                            |
| Start a reply with `note:` | It is saved as an internal note                                        |
| **Assign to me**           | The conversation is yours                                              |
| **Snooze**                 | It leaves the inbox for an hour, four hours, a day or a week           |
| **Close** / **Reopen**     | The ticket is closed or reopened                                       |

The post always shows the current status and assignee, whoever changed them and wherever. Replies
sent from Comms, by AI autopilot or by a colleague show up in the thread once they have really
left, so a reply that was undone never appears.

When a closed conversation gets a new message, it starts a new thread so the channel sees it.

> Anyone in the channel can read what customers write there. Use a private channel if not everyone
> should.

## Set up Slack

You create a small Slack app of your own. Comms fills in all of its settings, and nothing goes
through anyone else's server. You need permission to add apps to your Slack workspace.

1. In Comms, open **Settings → Admin → Apps → Slack** and click **Create Slack app**. Slack opens
   with everything filled in: pick your workspace, then **Next** and **Create**.
2. In Slack, open **OAuth & Permissions**, click **Install to workspace**, and copy the **Bot User
   OAuth Token** (`xoxb-…`) into Comms.
3. Open **Basic Information → App-Level Tokens**, click **Generate Token and Scopes**, add the
   `connections:write` scope, and copy the token (`xapp-…`) into Comms.
4. Type the channel, for example `#customers`. For a private channel, type `/invite @Comms` in it
   first.
5. Click **Install**, then open the app again and click **Test connection**.

That uses Slack's **Socket Mode**: Comms connects out to Slack, so it works on an office Mac with no
public address.

**Without Socket Mode.** If Comms has a public `https` address you can choose **Create without Socket
Mode** instead. Slack then calls Comms at `/api/integrations/slack/events`. Skip step 3 and paste the
**Signing Secret** from **Basic Information** in its place. If Slack shows the address as unverified
under **Event Subscriptions**, click **Retry** there.

## Set up Microsoft Teams

Teams has no equivalent of Socket Mode, so Comms needs a public `https` address (see
[Choose where it runs](hosting.md)). You also need an Azure account in the same organisation, and
permission to upload a custom app in Teams, which an admin may have to grant.

1. In the [Azure portal](https://portal.azure.com), create an **Azure Bot**. Choose the **Free**
   pricing tier, **Single Tenant**, and **Create new Microsoft App ID**.
2. On the bot's **Configuration** page, set the **Messaging endpoint** to the address Comms shows
   under **Settings → Admin → Apps → Microsoft Teams**. Copy the **Microsoft App ID** and **App
   Tenant ID** into Comms.
3. Next to the App ID click **Manage Password**, create a **New client secret**, and copy its
   **Value** into Comms. Azure shows it once.
4. On the bot's **Channels** page, add **Microsoft Teams**.
5. In Comms, click **Download Teams app**. In Teams, open **Apps → Manage your apps → Upload an
   app**, pick the file, and add it to the team that owns your channel. Teams asks a team owner to
   let the app read channel messages: that is how it sees replies.
6. In Teams, open the channel's **⋯** menu, choose **Get link to channel**, and paste the link into
   Comms.
7. Click **Install**, then open the app again and click **Test connection**.

Client secrets expire, after two years at most. When Teams stops working and Comms says Microsoft
rejected the app's credentials, make a new one and paste it in.

Use a standard channel. Teams delivers messages from private channels to apps unreliably.

## Who can reply

Everyone acts as themselves. The first time someone replies or presses a button, Comms looks for a
teammate with the same email address and acts as that person, with their role. People Comms can't
match can read the channel, but what they type is not sent, and they are told so.

Guests and people from other organisations are never matched by email, because their email address is
whatever their own organisation says it is.

An admin can link anyone by hand, or unlink them, under **People** in the app's settings. Someone
appears there after their first reply or click. Turning off a teammate's Comms account also stops
their replies from Slack and Teams.

**Approve before sending.** Set **A reply in the thread** to **Is saved as a draft for someone to
approve** and nothing typed in the channel reaches a customer by itself. It becomes a shared draft
that a teammate sends from Comms.

## Good to know

- Only text goes out. Files added in Slack or Teams are not sent; the person is told. Files from
  customers are listed by name, with **Open in Comms** to see them.
- Editing or deleting a reply in Slack or Teams does not change the text the customer got.
- Slack puts a ✅ on a reply once it has been sent. Teams doesn't let apps do that, so there only
  a failure is announced.
- Verification codes and automated texts are left out unless you switch them on.
- Campaigns don't fill the channel: a thread starts when a customer writes, not when you do.
- Customers who replied STOP can't be messaged from the channel either.
- On GovSlack, set `SLACK_API_URL=https://slack-gov.com/api`.

## Troubleshooting

**Nothing is posted.** Open the app in **Settings → Admin → Apps**: the last error is shown there.
Then click **Test connection**.

**Posts appear, but replies aren't sent.** Reply in the post's thread, not in the channel. In Slack,
check that there is an app-level token, or a signing secret if you don't use Socket Mode. In Teams,
check the messaging endpoint, and that the app was added to the team itself and not only to a chat.

**"isn't linked to a Comms teammate".** The person's Slack or Teams email differs from their Comms
one. Link them under **People** in the app's settings.
