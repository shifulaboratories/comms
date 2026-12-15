# Troubleshooting

Start with the health of each part, then find your symptom below.

- **Office Mac:** click the Comms icon in the menu bar. Each part (database, queue, Comms,
  BlueBubbles, Remote access) shows a green dot when it's running. **Restart** in the same menu
  fixes most things, and **Show logs** opens `~/Library/Logs/Comms/`.
- **Any setup:** in Comms, **Settings → Admin → Health** shows whether the background worker is
  alive. `/api/health` on your Comms address answers when the server is up.

## Messages stopped arriving

1. **Is BlueBubbles running?** On the Mac, open BlueBubbles and check it's started and still has
   **Full Disk Access** (System Settings → Privacy & Security → Full Disk Access). macOS updates
   sometimes switch it off.
2. **Is Messages signed in?** Open Messages on the Mac and send yourself a test message.
3. **Did the Mac sleep or restart?** See [The Mac restarted](#the-mac-restarted).
4. **Did BlueBubbles' address change?** On a cloud-hosted Comms, BlueBubbles' Cloudflare address
   changes when it restarts. On the connection's card in **Settings → Inboxes**, click
   **Update server URL** and paste the new one.
5. **Did Comms' address change?** Click **Re-register webhook** on the connection's card, so
   BlueBubbles sends new messages to the right place.
6. Click **Test** on the connection's card. It says what's wrong.

## Replies don't send

- Check **Settings → Admin → Health**: sends go through the background worker. On a cloud host,
  look for `[comms] background worker` in the logs.
- If you run a separate worker service, make sure it has the same `DATABASE_URL`, `REDIS_URL` and
  `APP_SECRET` as the web service.
- A message that failed shows the reason on the message itself. If the number has opted out
  (texted STOP), Comms won't message it.

## The Mac restarted

Comms starts again by itself if **Open Comms when this Mac starts** and **automatic login** are
both on. Without automatic login, the Mac waits at the login screen and nothing runs until someone
signs in. Turn it on in System Settings → Users & Groups. The Mac app's **Stay on** screen also sets
**Turn back on after a power cut**.

If the Mac went to sleep: Comms for Mac keeps it awake while it runs. On a manual install, check
System Settings → Energy, and `pmset -g` should show `sleep 0`.

## Teammates can't reach Comms

- **Comms Desktop doesn't list the office Mac.** It only finds Macs on the same network. Paste
  the team link (`http://<office-mac>.local:3000`) instead.
- **From home or another office:** turn on **Remote access** on the Mac (menu bar → Settings) and
  use that `https://` link.
- **The quick link stopped working.** Cloudflare quick links change when the Mac restarts. Set up
  a permanent address on your own domain in the same settings, or send the team the new link.
- **"Windows protected your PC" or "macOS can't check the app".** Expected until releases are
  signed: see [Downloads and installers](installers.md#security-warnings-on-first-open).

## Claude or ChatGPT won't connect

They need a public `https` address. See
[Claude, ChatGPT and MCP](mcp.md#if-it-doesnt-connect).

## Sign-in problems

- **An invite link doesn't work.** Invite links work once, for two weeks. An admin can send a
  new one from **Settings → People → Invite teammate**.
- **Magic links don't arrive.** They need email: set the `SMTP_*` variables (see the
  [configuration reference](../.env.example)). Passwords work without email.
- **Magic link opens in the browser, not Comms Desktop.** That's expected: use a password or
  Google/GitHub sign-in in the app.

## Comms won't start on a cloud host

- **A database or Redis error on boot.** `DATABASE_URL` or `REDIS_URL` is missing or wrong. On
  Railway, the references only resolve if the services are named exactly `Postgres` and `Redis`.
- **Cloudflare answers with a 503 naming what's missing.** Set `DATABASE_URL` and `REDIS_URL`
  with `npx wrangler secret put`, then deploy again. See [Cloudflare](../deploy/cloudflare/README.md).
- **Supabase migrations hang or fail.** Use the session pooler (port 5432), not the transaction
  pooler on 6543. See [Docker and Supabase](docker.md#supabase-for-the-database-and-files).

- **The setup page says "Almost there".** Comms started but can't use its database. The page
  names the problem (unreachable, wrong password, missing tables) and the fix for your platform.
- **BlueBubbles connects but no messages arrive.** BlueBubbles is sending webhooks to an address it
  can't reach. Open **Settings → Admin → Config → Public address**, make sure it's the address
  teammates use (not `localhost`), and save; Comms re-points BlueBubbles at it.

## Photos and files don't show

Attachments need storage. The office Mac keeps them on its disk automatically. Elsewhere, add a
bucket in **Settings → Admin → Config → Photos & files** and click **Test storage**, or set
`STORAGE_DIR` (one service with a disk or volume) or the `S3_*` variables. With a separate worker
service you need S3-compatible storage, since the two can't share a disk.

## Collecting logs for an issue

| Setup             | Where the logs are                                        |
| ----------------- | --------------------------------------------------------- |
| Comms for Mac     | `~/Library/Logs/Comms/` (menu bar → **Show logs**)        |
| Mac mini, by hand | `~/Library/Logs/comms.log`                                |
| Railway           | The service's **Deployments → Logs**                      |
| Cloudflare        | `npx wrangler tail`, and **Workers & Pages → Containers** |
| Docker            | `docker compose logs web`                                 |

Remove phone numbers and message text before posting, then
[open an issue](https://github.com/shifulaboratories/comms/issues).
