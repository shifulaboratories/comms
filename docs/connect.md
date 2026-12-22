# Comms Connect

Some services only talk to an app at one fixed web address. A Comms you host yourself isn't one, so
**Comms Connect** is a small relay that is: it holds the shared app's sign-in address and passes
messages on to your Comms.

It is **off until an admin turns it on**, and most of Comms never needs it.

| Service                                                | Needs Comms Connect?                                  |
| ------------------------------------------------------ | ----------------------------------------------------- |
| [GoHighLevel](gohighlevel.md)                          | Yes                                                   |
| HubSpot, signed in, or [as an inbox channel](#hubspot) | Yes                                                   |
| HubSpot with a [service key](hubspot.md)               | No                                                    |
| [Zendesk](zendesk.md)                                  | Only if your Comms can't be reached from the internet |
| Everything else under [Apps](plugins.md)               | No                                                    |

## Turn it on

You need the address of a relay: one someone runs for you, or [your own](#run-your-own-relay).

1. Open **Settings → Admin → Apps** and find **Other inboxes**.
2. Enter the relay's address, and its access code if it has one.
3. Click **Turn on Comms Connect**. The services it offers appear below.

Your Comms asks the relay for new messages, never the other way round. It works behind any router,
with no public address and no open ports.

## What the relay can see

- **Messages from the service pass through it.** It reads an incoming webhook to see which account
  it is for, encrypts it with a key only your Comms can open, and deletes it once collected, or
  after 24 hours.
- **Sign-ins pass through it.** The app's secret lives on the relay, so it fetches your access
  tokens and renews them. It hands them to your Comms and keeps no copy.
- **Texts from your customers don't.** Comms sends those straight to the service.
- **It stores** a random id and public key for your Comms, and which accounts belong to it.

If you'd rather trust nobody with that, run your own.

## Limits on texting strangers

GoHighLevel and HubSpot can start conversations, from a workflow for example. Apple switches off
numbers that text many people who don't answer, so Comms rations first messages. Anyone who has
ever written to you can always be answered.

| Limit                              | Default | What happens over it                                       |
| ---------------------------------- | ------- | ---------------------------------------------------------- |
| New people per day                 | 20      | Not sent                                                   |
| Pause when fewer than this % reply | 15%     | No new people until more answer (judged from 20 people up) |
| Texts in a row without an answer   | 2       | Not sent until they reply                                  |

A refused message is never queued for later. It shows as failed where it was written, with the
reason, and under **Not sent lately** in the connection's settings. Change the limits there too.
People who replied STOP are never texted, and Comms' own hourly and daily caps still apply.

The first message to someone new must have text, a number with its country code (`+1…`), and a
person who uses iMessage.

## HubSpot

With Comms Connect on, click **Connect** next to HubSpot and approve your account. That installs
the [HubSpot app](hubspot.md) without a service key. If you already use a key, it stays in use.

To also answer texts from HubSpot's own inbox:

1. Open the HubSpot connection under **Other inboxes**.
2. Choose the HubSpot inbox and enter your iMessage number or email, then click **Add channel**.
3. Switch the connection on.

New texts then arrive in HubSpot, replies written there go out as iMessage, and replies written in
Comms show up there. This needs a relay whose app has a HubSpot channel, and a HubSpot plan that
includes custom channels.

## Run your own relay

The relay is the same image as Comms with a different start command, plus a small Postgres
database:

```bash
docker run -p 3100:3100 \
  -e RELAY_PUBLIC_URL=https://connect.example.com \
  -e RELAY_DATABASE_URL=postgresql://user:pass@host:5432/relay \
  -e GOHIGHLEVEL_CLIENT_ID=… -e GOHIGHLEVEL_CLIENT_SECRET=… \
  -e HUBSPOT_CLIENT_ID=… -e HUBSPOT_CLIENT_SECRET=… \
  ghcr.io/shifulaboratories/comms pnpm --filter @comms/relay start
```

Put it behind HTTPS. It creates its own tables, and `/health` says whether it is up. Run several
copies against one database if you like.

| Variable                                   | What it's for                                                      |
| ------------------------------------------ | ------------------------------------------------------------------ |
| `RELAY_PUBLIC_URL`                         | Required. The https address people and services reach it at        |
| `RELAY_DATABASE_URL`                       | Postgres. `DATABASE_URL` works too                                 |
| `PORT`                                     | Default 3100                                                       |
| `RELAY_ACCESS_CODES`                       | Comma-separated. Only a Comms with one of these can sign up        |
| `RELAY_TRUST_PROXY`                        | `true` behind a proxy that sets `X-Forwarded-For`                  |
| `GOHIGHLEVEL_CLIENT_ID`, `…_CLIENT_SECRET` | Your GoHighLevel app. Leave out to not offer it                    |
| `HUBSPOT_CLIENT_ID`, `…_CLIENT_SECRET`     | Your HubSpot app. Leave out to not offer it                        |
| `HUBSPOT_CHANNEL_ID`                       | The custom channel, for answering from HubSpot's inbox             |
| `GOHIGHLEVEL_SCOPES`, `HUBSPOT_SCOPES`     | Replace the scopes it asks for                                     |
| `HUBSPOT_OPTIONAL_SCOPES`                  | Replace the ones HubSpot may leave out                             |
| `GOHIGHLEVEL_WEBHOOK_KEYS`                 | Replace the public key webhooks are checked with, if it is rotated |

A Comms can suggest your relay to its admins with `COMMS_CONNECT_URL`. It only fills in the box.

### The GoHighLevel app

In the [GoHighLevel developer portal](https://marketplace.gohighlevel.com), create an app that is
installed by **sub-accounts**.

- **Redirect URL:** `https://connect.example.com/oauth/callback`
- **Scopes:** `contacts.readonly`, `contacts.write`, `conversations.readonly`,
  `conversations.write`, `conversations/message.readonly`, `conversations/message.write`,
  `locations.readonly`
- **Conversation provider:** type **SMS**, with the delivery URL
  `https://connect.example.com/webhooks/hl`. Leave **Is this a Custom Conversation Provider**
  unticked, so it can replace the sub-account's SMS provider.
- **Webhook URL:** `https://connect.example.com/webhooks/hl`, for the uninstall event.

### The HubSpot app

In a [HubSpot developer account](https://developers.hubspot.com), create an app.

- **Redirect URL:** `https://connect.example.com/oauth/callback`
- **Required scopes:** `oauth`, `crm.objects.contacts.read`, `crm.objects.contacts.write`,
  `crm.objects.deals.read`
- **Optional scopes:** `conversations.read`, `conversations.custom_channels.read`,
  `conversations.custom_channels.write`, `files`, `crm.schemas.contacts.write`

For the inbox channel, register it once and put the id it prints in `HUBSPOT_CHANNEL_ID`:

```bash
RELAY_PUBLIC_URL=https://connect.example.com HUBSPOT_APP_ID=… HUBSPOT_DEVELOPER_API_KEY=… \
  pnpm --filter @comms/relay register-hubspot-channel
```

## If something's wrong

- **"Could not reach the relay"**: the address is wrong or the relay is down. Messages wait there for
  up to 24 hours.
- **A connection says it is signed out**: click **Connect** again. Its settings are kept.
- **"This account was connected to another Comms"**: an account belongs to one Comms at a time, the
  last one that connected it.
