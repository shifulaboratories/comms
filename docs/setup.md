# Set up Comms, start to finish

About ten minutes, in two parts:

1. **[The office Mac](#part-1-the-office-mac)**: once, by whoever sets Comms up. One app runs
   everything.
2. **[Everyone on the team](#part-2-everyone-on-the-team)**: Windows, Mac, Linux or a phone. A
   minute each.

```
 Customers ⇄ iMessage ⇄ BlueBubbles ⇄ Comms for Mac ──── Comms Desktop (Windows, Mac, Linux)
             └─────────── the office Mac ──────────┘ └─── or any browser or phone
```

No Terminal, no cloud accounts, no hosting bill. (Prefer the cloud? See
[other ways to host it](../README.md#other-ways-to-host-it). The team part is the same.)

The same guide, with download buttons, is on the website's `/setup` page.

---

## Part 1: the office Mac

### Before you start

- [ ] A Mac that can stay on. A Mac mini is ideal. macOS 13 or later.
- [ ] The Apple ID (phone number or email) your customers already text.
- [ ] The Mac's login password, for two settings macOS protects.

### Download

From the [latest release](https://github.com/shifulaboratories/comms/releases/latest):

| Your Mac                     | Download                                                                                                                               |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Apple silicon (M1 and later) | [Comms-for-Mac-Apple-Silicon.dmg](https://github.com/shifulaboratories/comms/releases/latest/download/Comms-for-Mac-Apple-Silicon.dmg) |
| Intel                        | [Comms-for-Mac-Intel.dmg](https://github.com/shifulaboratories/comms/releases/latest/download/Comms-for-Mac-Intel.dmg)                 |

Not sure which? Apple menu → **About This Mac**. "Chip: Apple M…" means Apple silicon.

The app walks you through six screens. Here is what each one asks.

### 1. Welcome: install the app

Open the download, drag **Comms** into **Applications**, and open it. A speech-bubble icon appears
in the menu bar and setup starts.

> macOS says it can't check the app? Open **System Settings → Privacy & Security** and click
> **Open Anyway**. You only do this once.

### 2. iMessage: sign the Mac in

Comms sends and receives through the Messages app on this Mac. Click **Open Messages** and sign in
with the shared Apple ID.

- In **Messages → Settings → iMessage**, tick the number or email customers text.
- Send yourself a test message.

### 3. BlueBubbles: one click

[BlueBubbles](https://bluebubbles.app) is the free, open-source app that lets Comms read and send
iMessages. Click **Install BlueBubbles**; Comms downloads it and opens it for you. In BlueBubbles:

- Turn on **Full Disk Access** when it asks. macOS opens the right page; flip the switch.
- Choose any server password. You don't need to remember it: Comms reads it.
- If it asks how to connect from outside, the simplest option is fine. Comms is on this same Mac.

Comms ticks green when it sees BlueBubbles. If it can't, it asks you to type the password.

### 4. Stay on: keep it running

Messages only flow while the Mac is on. This screen turns on:

- **Open Comms when this Mac starts**
- **Keep this Mac awake** (the screen can still turn off)
- **Turn back on after a power cut** (asks for the Mac's password once)

Also turn on **automatic login** (the button opens Users & Groups), so a restart never waits for
someone to type a password.

### 5. Start: create your account

Comms starts by itself: its database, its queue and the server. The first start takes about a
minute. Then click **Open Comms** and create the admin account.

A card says **BlueBubbles is ready on this Mac**. Click **Connect**: everything is filled in, and
your iMessage history appears in the inbox.

### 6. Your team: invite everyone

In Comms, open **Settings → People** and click **Invite teammate** for each person. Type their
email and Comms gives you a message to paste into Slack or an email: the app downloads plus their
own link, where they choose a name and password. Nobody shares passwords, and the link works once,
for two weeks.

The app's last screen also has the **team link** (like `http://office-mac.local:3000`), a QR code
for phones, and **Copy invite**, a general message with the download links for everyone.

The menu bar icon keeps all of this: the status of each part, the team link, **Copy invite**,
restart, settings and logs.

### Optional extras

- **Use Comms away from the office**, or from Claude and ChatGPT: menu bar → **Settings → Remote
  access** gives a free `https://` link through Cloudflare, or a permanent address on your domain.
- **AI replies and summaries**: add an Anthropic API key in Comms' settings.
- **WhatsApp, Signal, Instagram and more**: [channels guide](channels.md).
- **Backups**: turn on Time Machine. Everything Comms keeps is in
  `~/Library/Application Support/Comms`.

---

## Part 2: everyone on the team

Teammates don't install a server. **Comms Desktop** is the inbox in its own window, with an unread
badge, notifications that keep coming with the window closed, and updates by itself.

| Computer | Download                                                                                                                                                                                                            | Install                                                        |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| Windows  | [Comms-Desktop-Setup.exe](https://github.com/shifulaboratories/comms/releases/latest/download/Comms-Desktop-Setup.exe)                                                                                              | Open it. It installs in seconds; no admin password, no wizard. |
| Mac      | [Comms-Desktop-Mac.dmg](https://github.com/shifulaboratories/comms/releases/latest/download/Comms-Desktop-Mac.dmg)                                                                                                  | Drag to Applications, open.                                    |
| Linux    | [AppImage](https://github.com/shifulaboratories/comms/releases/latest/download/Comms-Desktop-Linux.AppImage) or [.deb](https://github.com/shifulaboratories/comms/releases/latest/download/Comms-Desktop-Linux.deb) | Make the AppImage executable and open it, or install the .deb. |
| Phone    | nothing                                                                                                                                                                                                             | Open the team link. "Add to Home Screen" makes it an app.      |

Then:

1. Open your invite link. In Comms Desktop, paste it on the first screen; it connects and opens
   the right page. (On the office Wi-Fi the app also lists the Mac by itself.)
2. Choose your name and a password. You go straight to the inbox.
3. Leave **Open Comms when I sign in** ticked.

> **Windows says "Windows protected your PC"?** Click **More info → Run anyway**.
> **macOS can't check the app?** System Settings → Privacy & Security → **Open Anyway**.
> Both go away once the release is code-signed ([how](../apps/desktop/README.md#releases-and-signing)).

---

## If something's off

**Comms Desktop doesn't list the office Mac.** It only finds Macs on the same network. Paste the
team link instead. From another network, turn on Remote access on the Mac and use that link.

**Messages stopped arriving.** Click the menu bar icon on the office Mac: each part shows a green
dot when it's running. If BlueBubbles is red, open it and check it's started and still has Full
Disk Access. **Restart** in the same menu fixes most things. Logs: menu → **Show logs**.

**The Mac restarted.** Comms starts again by itself if "Open Comms when this Mac starts" and
automatic login are on.

**Why can't Windows run the whole thing?** iMessage only works on a Mac, so Comms lives there.
Windows, Linux and phones connect to it.

Still stuck? [Open an issue](https://github.com/shifulaboratories/comms/issues).
