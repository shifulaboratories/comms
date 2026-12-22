# Google Calendar

Hides the times your team is already busy from **Offer times**. Comms asks
Google only for free/busy, so it never sees what an event is or who is in it.
Optional, and off until an admin installs it.

It connects with a Google service account: a robot Google account that your
calendars are shared with. Nobody has to sign in, and it works without a public
address.

## Set it up

1. In the [Google Cloud console](https://console.cloud.google.com), pick or
   create a project and enable the **Google Calendar API**.
2. Go to **IAM & Admin → Service accounts** and create one. It needs no roles.
3. Open it, then **Keys → Add key → Create new key → JSON**. A file downloads.
4. In Google Calendar, open each teammate's calendar settings, and under
   **Share with specific people** add the service account's email address with
   **See only free/busy (hide details)**.
5. In Comms: **Settings → Admin → Apps → Google Calendar**. Paste the whole
   file, list the calendars by email address, and click **Install**.
   **Test connection** tells you which calendar isn't shared yet, if any.

Two things can get in the way on Google Workspace. Some organizations block
service account keys, and some block sharing calendars outside the company. A
Workspace admin can allow both.

| **Offer a time when**            | Good for                                   |
| -------------------------------- | ------------------------------------------ |
| Everyone listed is free          | One person, or a team that meets together  |
| At least one person is free      | Any of several people can take the meeting |
| The teammate offering it is free | Each person books their own time           |

The last one matches the teammate's Comms email address to a calendar.

## Use it

Click **Times** in a reply. Slots still come from your business hours, minus
whatever the calendar says is taken. If Google can't be reached, the list says
so and shows business hours only.
