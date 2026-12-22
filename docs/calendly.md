# Calendly

Drop a booking link into a reply, and see the booking (or the reschedule, or
the cancellation) in the same conversation. Optional, and off until an admin
installs it. Works on Calendly's free plan.

## Set it up

1. In Calendly: **Integrations & apps → API and webhooks → Personal access
   tokens**, and generate a token.
2. In Comms: **Settings → Admin → Apps → Calendly**, paste the token, and click
   **Install**.

| Setting               | What it does                                                                      |
| --------------------- | --------------------------------------------------------------------------------- |
| **Booking link**      | The link agents insert. Blank uses your Calendly page.                            |
| **Show bookings for** | Your own calendar, or everyone's. Everyone's needs a token from a Calendly admin. |
| **Text a reminder**   | Off by default. See [Reminder texts](#reminder-texts).                            |

Comms registers its own webhook with Calendly. That needs a public https
address (**Settings → Admin → Config → Public address**). Without one, booking
links still work, but bookings won't show up. The app's card says whether live
updates are on, and why not if they aren't.

## Use it

In a reply, open **Apps → Insert booking link**. Name an event type to use a
different one, or tick **Works for one booking only** for a link that expires
once it is used.

When the customer books, a line appears in the conversation and the person it
is assigned to is notified. Comms finds the conversation by the link that was
sent, so it works even if the customer books with an email you have never seen.
Bookings made some other way are matched by email or phone number, and ignored
if nobody matches.

## Reminder texts

With **Text a reminder** on, a booking schedules a text to the customer (15
minutes, 1 hour, 2 hours or 1 day before). It shows in the conversation first,
where anyone who can reply can cancel it. If the booking moves, the reminder
moves with it. If it is cancelled, so is the reminder.

A reminder is never sent to someone who opted out, after the meeting has
started, or once the app or its reminders are switched off.
