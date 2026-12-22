# HubSpot

Connect Comms to HubSpot to see a contact and their deals next to the chat, keep names in step,
and have your texts show up on the contact's timeline. It is **off until an admin installs it**.

## Connect it

1. In HubSpot, go to **Development → Keys → Service keys** and click **Create service key**.
   You need to be a super admin or have the _Developer tools access_ permission.
2. Give it a name such as "Comms" and add these scopes:

   | Scope                        | Used for                                           |
   | ---------------------------- | -------------------------------------------------- |
   | `crm.objects.contacts.read`  | Finding the person you're texting                  |
   | `crm.objects.contacts.write` | Adding new contacts, logging texts                 |
   | `crm.objects.deals.read`     | Showing deals in the sidebar                       |
   | `crm.schemas.contacts.write` | Only for [texting properties](#texting-properties) |

3. Create the key and copy it.
4. In Comms, open **Settings → Admin → Apps → HubSpot**, paste the key and click **Install**.
   Open the app again and click **Test connection** to check it.

### If you already use a private app

HubSpot no longer lets anyone create legacy private apps, but the ones you have keep working. If
you connected Comms with a private app token, nothing needs to change. To move to a service key,
paste it over the old token and save.

### Replacing a key

HubSpot suggests rotating keys every six months. Choose **Rotate and expire later** in HubSpot,
paste the new key into Comms, and the old one stops working after seven days.

### Signing in instead of using a key

With [Comms Connect](connect.md#hubspot) turned on you can approve Comms in HubSpot instead of
making a key, and answer texts from HubSpot's own inbox.

## What it does

- **Sidebar.** The contact, their company, lifecycle stage and latest deals.
- **New contacts.** When a conversation is closed, or someone clicks **Add to CRM**, Comms finds
  the person by email or phone and creates them if they're missing.
- **Texts on the timeline.** When a conversation is closed, what was said since the last time it
  was logged is added to the contact as one text message (SMS) entry. WhatsApp and LinkedIn
  conversations are logged as those types. Other apps, and stretches with only internal notes,
  are logged as a note because HubSpot has no message type for them. Prefer notes for everything?
  Set **Log them as** to **Notes**.
- **Names and companies.** Edits made in HubSpot reach Comms within about 15 minutes.

Internal notes written in Comms are included in the log, marked "(internal note)". Group chats are
never logged. Each entry holds up to the last 60 messages.

## Texting properties

Turn on **Keep texting properties on HubSpot contacts** to keep four properties up to date, in a
"Texting (Comms)" group that Comms creates for you:

| Property                 | Internal name               | Updated when                   |
| ------------------------ | --------------------------- | ------------------------------ |
| Last text received       | `comms_last_text_received`  | They text you                  |
| Last text sent           | `comms_last_text_sent`      | Your team texts them           |
| Text conversation status | `comms_conversation_status` | It is opened, snoozed, closed… |
| Text conversation link   | `comms_conversation_url`    | The first text                 |

Use them in HubSpot lists, reports and workflows, for example "texted us in the last 7 days". This
is off by default and needs the `crm.schemas.contacts.write` scope. Click **Test connection** after
turning it on: it creates the properties and tells you if the scope is missing.

People who aren't in HubSpot yet get these properties once their first conversation is logged.

## If something's wrong

The app shows its last error in **Settings → Admin → Apps**.

- **HubSpot 401**: the key was deleted, expired or pasted incompletely.
- **HubSpot 403**: a scope is missing. Edit the key in HubSpot and add it.
