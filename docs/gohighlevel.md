# GoHighLevel

Use Comms as a GoHighLevel sub-account's SMS provider: texts sent from its conversations and
workflows go out as iMessage from your number, and answers arrive in GoHighLevel and in Comms.

It is **off until an admin connects it**, and needs [Comms Connect](connect.md).

## Connect it

1. In Comms, open **Settings → Admin → Apps → Other inboxes** and
   [turn on Comms Connect](connect.md#turn-it-on).
2. Next to GoHighLevel, click **Connect**, continue, and choose **one sub-account**, not the whole
   agency.
3. Back in Comms, open the new connection and choose the Comms inbox it should use.
4. In GoHighLevel, open the sub-account's **Settings → Phone Numbers → Advanced Settings → SMS
   Provider**, choose Comms and save.
5. Switch the connection on in Comms.

From step 4 on, everything the sub-account sends as SMS comes to Comms. While the connection is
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
- **Nothing arrives in Comms**: check step 4, the SMS provider.
- **You want your old provider back**: change it back in step 4, then disconnect in Comms.
