# Cal.com

Booking links in replies and bookings in the conversation, with Cal.com or your
own self-hosted copy of it. Optional, and off until an admin installs it.

## Set it up

1. In Cal.com: **Settings → Developer → API keys**, and create a key.
2. In Comms: **Settings → Admin → Apps → Cal.com**. Paste the key and the
   booking link you want agents to insert, and click **Install**.

Self-hosting Cal.com? Put your API's address in **API address**. Leave it blank
for cal.com.

Comms registers its own webhook, which needs a public https address
(**Settings → Admin → Config → Public address**). The app's card says whether
live updates are on, and why not if they aren't.

## Use it

In a reply, open **Apps → Insert booking link**. When the customer books,
reschedules, cancels, or asks for a time that needs approval, a line appears in
the conversation the link was sent from. Bookings made some other way are
matched by email or phone number.

**Text a reminder** is off by default and works the same as it does for
[Calendly](calendly.md#reminder-texts).
