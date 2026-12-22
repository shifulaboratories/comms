# Connecting other inboxes

A team that works in [GoHighLevel](gohighlevel.md), [HubSpot](hubspot-inbox.md) or
[Zendesk](zendesk.md) can read and answer your texts from there. Comms connects **straight to each
of them** with an app or key you make in your own account. Nothing passes through anyone else, and
it costs nothing.

All of it is **off until an admin turns it on**.

| Service                             | What you make there       | Needs a [public address](#a-public-address) |
| ----------------------------------- | ------------------------- | ------------------------------------------- |
| [GoHighLevel](gohighlevel.md)       | A private marketplace app | Yes                                         |
| [HubSpot's inbox](hubspot-inbox.md) | A private developer app   | Yes                                         |
| [HubSpot contacts](hubspot.md)      | A service key             | No                                          |
| [Zendesk](zendesk.md)               | A Conversations API key   | Yes                                         |

Neither GoHighLevel nor HubSpot has to review a private app. They limit how many customers can
install one (5 GoHighLevel agencies, 10 HubSpot accounts), which is plenty for your own.

## A public address

These services send new messages to your Comms, so they need an `https://` address that works from
anywhere and stays the same.

- **Comms for Mac:** turn on [outside access](hosting.md) with **your own domain**. The free quick
  link changes when the Mac restarts, and each service would have to be told.
- **Railway, Cloudflare or your own server:** you already have one.
- **Can't have one?** [Run a relay](#run-a-relay).

Check that **Settings → Admin → Config → Public address** shows it before you make an app: the
addresses Comms gives you to paste are built from it.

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

## Run a relay

You only need this if your Comms can't have a public address. A relay is a small server with one,
run by you or someone you trust. The services talk to it, and your Comms asks it for new messages,
never the other way round, so it works behind any router with no open ports.

We don't host one.

### What a relay can see

- **Messages from the service pass through it.** It reads an incoming webhook to see which account
  it is for, encrypts it with a key only your Comms can open, and deletes it once collected, or
  after 24 hours.
- **Sign-ins pass through it.** The app's secret lives on the relay, so it fetches your access
  tokens and renews them. It hands them to your Comms and keeps no copy.
- **Texts from your customers don't.** Comms sends those straight to the service.
- **It stores** a random id and public key for your Comms, and which accounts belong to it.

### Start it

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
| `RELAY_ACCESS_CODES`                       | Comma-separated. Set one, so only your Comms can sign up           |
| `RELAY_TRUST_PROXY`                        | `true` behind a proxy that sets `X-Forwarded-For`                  |
| `GOHIGHLEVEL_CLIENT_ID`, `…_CLIENT_SECRET` | Your GoHighLevel app. Leave out to not offer it                    |
| `HUBSPOT_CLIENT_ID`, `…_CLIENT_SECRET`     | Your HubSpot app. Leave out to not offer it                        |
| `HUBSPOT_CHANNEL_ID`                       | The custom channel, for answering from HubSpot's inbox             |
| `GOHIGHLEVEL_SCOPES`, `HUBSPOT_SCOPES`     | Replace the scopes it asks for                                     |
| `HUBSPOT_OPTIONAL_SCOPES`                  | Replace the ones HubSpot may leave out                             |
| `GOHIGHLEVEL_WEBHOOK_KEYS`                 | Replace the public key webhooks are checked with, if it is rotated |

A Comms can suggest your relay to its admins with `COMMS_CONNECT_URL`. It only fills in the box.

### Its apps

Make the [GoHighLevel](gohighlevel.md#1-make-the-app) and [HubSpot](hubspot-inbox.md#1-make-the-app)
apps as their guides say, with the relay's addresses in place of the ones Comms shows, and give the
keys to the relay instead of to Comms:

| Where                                    | Address                                      |
| ---------------------------------------- | -------------------------------------------- |
| Redirect URL, both apps                  | `https://connect.example.com/oauth/callback` |
| GoHighLevel webhook and SMS delivery URL | `https://connect.example.com/webhooks/hl`    |

For HubSpot's inbox, register the channel once and put the id it prints in `HUBSPOT_CHANNEL_ID`:

```bash
RELAY_PUBLIC_URL=https://connect.example.com HUBSPOT_APP_ID=… HUBSPOT_DEVELOPER_API_KEY=… \
  pnpm --filter @comms/relay register-hubspot-channel
```

### Use it

1. In Comms, open **Settings → Admin → Apps → Other inboxes** and then **No public address? Use a
   relay**.
2. Enter its address and access code, and click **Use this relay**.
3. Click **Connect** next to the service.

If you also saved an app of your own in Comms, Comms uses that one and connects directly.

## If something's wrong

- **A connection says it is signed out**: click **Connect** again. Its settings are kept.
- **"Open Comms at … and connect from there"**: you opened Comms at another address, such as the
  Mac's own. The sign-in has to come back to the public one.
- **"The sign-in didn't go through"**: the client secret is wrong, or the redirect URL in the app
  isn't exactly the one Comms shows.
- **Your Comms moved to a new address**: change the addresses in your GoHighLevel app and your
  Zendesk webhook. For HubSpot, change the redirect URL, then open the connection and click
  **Update channel**.
- **"Could not reach the relay"**: its address is wrong or it is down. Messages wait there for up to
  24 hours.
