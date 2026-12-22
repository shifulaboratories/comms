# Zendesk

Let agents answer texts from Zendesk Agent Workspace. Everyone who texts you becomes a messaging
conversation there, and what agents write goes out as iMessage.

It is **off until an admin connects it**, uses your own API key, and needs a Zendesk plan with the
Conversations API (Suite Professional or higher).

## Connect it

1. In Comms, open **Settings → Admin → Apps → Other inboxes** and click **Connect** next to Zendesk.
   Keep that window open: it shows a webhook address.
2. In Zendesk, open **Admin Center → Apps and integrations → Conversations integrations** and create
   an integration.
3. Turn on its webhook, paste the address from Comms, and subscribe to **Conversation message**.
4. Copy the app ID, key ID, secret key and the webhook's shared secret into Comms, with your
   subdomain (the part before `.zendesk.com`), and click **Save keys**. Comms checks them right away.
5. Choose the Comms inbox, save, and switch the connection on.

Zendesk has to reach the webhook address, so your Comms needs a
[public address](connect.md#a-public-address). If it can't have one, add
[a relay](connect.md#run-a-relay) **before** step 1 and the address will be the relay's instead.

## What it does

- **Texts from customers** appear as messages from them, with photos and voice messages.
- **Agents' answers** are texted, and marked "Zendesk" in Comms.
- **Replies written in Comms** appear in Zendesk under the teammate's name.
- **Bots stay quiet.** Zendesk's bot replies aren't texted to customers unless you turn on **Also
  send what Zendesk's bots write**.
- **Failed texts** are answered with "Not delivered" and the reason, in the same conversation.
- **Not copied:** internal notes, reactions, group chats, sign-in codes, automated senders, and
  anything from before you switched it on.

Agents can only answer people who have texted since you connected it; Zendesk can't start a text
conversation.

## If something's wrong

- **"Zendesk didn't accept that"**: check the app ID and that the key belongs to this integration.
- **Answers don't arrive in Comms**: the shared secret is wrong, or the webhook isn't subscribed to
  conversation messages.
