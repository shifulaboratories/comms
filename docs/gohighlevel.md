# GoHighLevel

Use Comms as a GoHighLevel sub-account's SMS provider: texts sent from its conversations and
workflows go out as iMessage from your number, and answers arrive in GoHighLevel and in Comms.

It is **off until an admin connects it**. Comms talks to GoHighLevel directly, through a private app
you make once. That's free and needs no review. Your Comms needs a
[public address](connect.md#a-public-address).

## Connect it

### 1. Make the app

1. In Comms, open **Settings → Admin → Apps → Other inboxes** and click **Connect** next to
   GoHighLevel. Keep it open: it shows the addresses and scopes to copy.
2. Sign in to the [GoHighLevel developer portal](https://marketplace.gohighlevel.com) and create an
   app. Make it **private**, with **Sub-account** as the target user.
3. Under **Advanced Settings → Auth**, add the scopes and the redirect URL from Comms.
4. Add a **client key**. Copy the ID and secret into Comms now: the secret is shown once.
5. Add the webhook URL from Comms, so Comms hears when the app is uninstalled.
6. Add a **conversation provider**: type **SMS**, with the delivery URL from Comms. Leave **Is this a
   Custom Conversation Provider** unticked, so it can replace the sub-account's SMS provider.

### 2. Sign in

1. In Comms, click **Save and sign in**, and choose **one sub-account**, not the whole agency.
2. Back in Comms, open the new connection and choose the Comms inbox it should use.

For more sub-accounts, click **Connect** again. The app is only made once.

### 3. Switch over

1. In GoHighLevel, open the sub-account's **Settings → Phone Numbers → Advanced Settings → SMS
   Provider**, choose your app and save.
2. Switch the connection on in Comms.

From then on, everything the sub-account sends as SMS comes to Comms. While the connection is
switched off, those messages fail with a note saying so, and nobody is texted.

## What it does

- **Texts from GoHighLevel** are sent as iMessage, photos included, and marked "GoHighLevel" in Comms.
  Delivered, read and failed show up there.
- **Texts from customers** are added to the matching contact. People who aren't in GoHighLevel are
  added as contacts; turn that off in the connection's settings.
- **Replies written in Comms** or on the phone are copied to GoHighLevel too, so its history is
  complete.
- **Not copied:** internal notes, reactions, group chats, sign-in codes, automated senders, and
  anything from before you switched it on.

## Workflows and cold lists

A workflow can text thousands of people in minutes. Apple blocks numbers that do. Comms therefore
[limits first messages](connect.md#limits-on-texting-strangers) to people who never wrote to you:
20 new people a day, two unanswered texts each, and a pause when hardly anyone replies. Refused
messages show as failed in GoHighLevel with the reason.

Comms can't fall back to SMS for people without iMessage. Those messages fail in GoHighLevel, so a
workflow can branch on it.

## If something's wrong

- **Everything fails with "switched off in Comms"**: switch the connection on.
- **"The phone number needs its country code"**: save the contact's number as `+1 555 123 4567`.
- **Nothing arrives in Comms**: check the SMS provider in step 3, and that the app's delivery URL is
  the one Comms shows under **Your GoHighLevel app**.
- **You want your old provider back**: change it back in step 3, then disconnect in Comms.
