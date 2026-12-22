# Attio

Connect Comms to Attio to see a person and their deals next to the chat, keep names in step, and
log conversations as notes. It is **off until an admin installs it**.

## Connect it

1. In Attio, open the menu next to your workspace name and choose **Workspace settings →
   Developers**. Only workspace admins can do this.
2. Click **New access token**, name it "Comms" and set these scopes:

   | Scope                | Access         | Used for                                 |
   | -------------------- | -------------- | ---------------------------------------- |
   | Records              | Read and write | Finding and adding people, reading deals |
   | Object configuration | Read           | Needed by Attio for any record request   |
   | Notes                | Read and write | Logging conversations                    |

3. Copy the token. In Comms, open **Settings → Admin → Apps → Attio**, paste it and click
   **Install**.
4. Open the app again and click **Test connection**. It names any scope that's missing.

## What it does

- **Sidebar.** The person, their job title and company, and their five newest deals with stage and
  value. If your workspace doesn't use Attio's Deals object, that part is left out.
- **New people.** When a conversation is closed, or someone clicks **Add to CRM**, Comms finds the
  person by email or phone and creates them if they're missing. Short codes such as 72727 can't be
  stored in Attio and are skipped.
- **Notes.** When a conversation is closed, what was said since the last time it was logged is added
  to the person as a note, with internal notes marked. Group chats are never logged.
- **Names and companies.** Edits made in Attio reach Comms, usually within 15 minutes. This covers
  people Comms has already matched to an Attio record by logging a conversation or **Add to CRM**.
  When it first matches someone, Attio only fills in a name or company that Comms doesn't have.

Each of these can be turned off in the app's settings.

Attio's API can't list recent changes, so Comms re-reads the people it has matched, 500 every 15
minutes. With more than that, an edit can take a few rounds to arrive.
