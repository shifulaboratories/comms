# Downloads and installers

There are two apps, and most teams need both: **one Mac runs Comms** (Comms for Mac), and
everyone else uses **Comms Desktop** or a browser. Every file is attached to the
[latest release](https://github.com/shifulaboratories/comms/releases/latest) on GitHub, and the
links below always point at the newest one.

## Which one do I need?

| You are…                                          | Download                              | What it does                                                 |
| ------------------------------------------------- | ------------------------------------- | ------------------------------------------------------------ |
| Setting up the office Mac (the one with iMessage) | **Comms for Mac**                     | Runs all of Comms on that Mac: database, iMessage, the inbox |
| A teammate on Windows, Mac or Linux               | **Comms Desktop**                     | The inbox in its own window, with notifications and a badge  |
| A teammate on a phone                             | nothing                               | Open the team link; "Add to Home Screen" makes it an app     |
| Hosting in the cloud                              | the Docker image, built from the repo | See [Choose where it runs](hosting.md)                       |

## Comms for Mac (the server)

| Your Mac                     | Download                                                                                                                               |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Apple silicon (M1 and later) | [Comms-for-Mac-Apple-Silicon.dmg](https://github.com/shifulaboratories/comms/releases/latest/download/Comms-for-Mac-Apple-Silicon.dmg) |
| Intel                        | [Comms-for-Mac-Intel.dmg](https://github.com/shifulaboratories/comms/releases/latest/download/Comms-for-Mac-Intel.dmg)                 |

Not sure which? Apple menu → **About This Mac**. "Chip: Apple M…" means Apple silicon.

A menu bar app that turns the Mac into the whole Comms server. It bundles Node.js, PostgreSQL 17,
Valkey (a Redis-compatible queue) and Comms, installs BlueBubbles with one button, and keeps
everything running. Its six setup screens are walked through in [Set up Comms](setup.md).

![Connect your iMessage: BlueBubbles is ready on this Mac, with a Connect iMessage button](assets/readme/one-click-connect.png)

Where it keeps things:

| What                                | Where                                        |
| ----------------------------------- | -------------------------------------------- |
| Database, queue, settings           | `~/Library/Application Support/Comms/`       |
| Photos and files from conversations | `~/Library/Application Support/Comms/files/` |
| Logs, one per part                  | `~/Library/Logs/Comms/`                      |

Comms listens on port 3000 (or the next free one) so the team can reach it at
`http://<this-mac>.local:3000`. Because data lives outside the app, [updating](updates.md) is
just replacing the app.

> Prefer Homebrew-managed services and a Terminal? The [manual Mac mini guide](../deploy/mac-mini/README.md)
> runs the same stack by hand.

## Comms Desktop (the team app)

| Computer | Download                                                                                                                                                                                                            | Install                                                        |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| Windows  | [Comms-Desktop-Setup.exe](https://github.com/shifulaboratories/comms/releases/latest/download/Comms-Desktop-Setup.exe)                                                                                              | Open it. It installs in seconds; no admin password, no wizard. |
| Mac      | [Comms-Desktop-Mac.dmg](https://github.com/shifulaboratories/comms/releases/latest/download/Comms-Desktop-Mac.dmg)                                                                                                  | Drag to Applications, open.                                    |
| Linux    | [AppImage](https://github.com/shifulaboratories/comms/releases/latest/download/Comms-Desktop-Linux.AppImage) or [.deb](https://github.com/shifulaboratories/comms/releases/latest/download/Comms-Desktop-Linux.deb) | Make the AppImage executable and open it, or install the .deb. |

On first launch it lists the Comms servers it finds on your network (Comms for Mac announces
itself), or you paste the link from your invite, such as `http://office-mac.local:3000` or a
`https://` Remote access link.

![Comms Desktop on Windows: Connect to your team's Comms, with the office Mac found on this network](assets/readme/desktop-connect.png)

What it adds over a browser tab:

- An unread badge on the taskbar (Windows) or dock (Mac, Linux).
- Notifications keep coming with the window closed: it stays in the tray.
- Opens when you sign in to the computer.
- Finds the office Mac on the Wi-Fi, and reconnects by itself when the Mac comes back after a
  restart.
- Updates itself from GitHub Releases (Windows, the Linux AppImage, and signed Mac builds).

It is a thin window onto the server, not a second copy of Comms: nothing is stored on the computer
except the server address and your sign-in cookie. Magic-link sign-in emails open in your browser,
not the app, so use a password or Google/GitHub sign-in there.

## Security warnings on first open

Until a release is code-signed, the operating system warns once:

- **Windows: "Windows protected your PC".** Click **More info → Run anyway**.
- **macOS: "can't check the app".** Open **System Settings → Privacy & Security** and click
  **Open Anyway**.

Both go away once the release is signed. Maintainers: see
[Signing the installers](signing.md).

## Why Windows doesn't run the server

iMessage only works on a Mac, so the Mac that sends your iMessages is the natural home for Comms.
Windows, Linux and phones connect to it. If you'd rather not depend on the office Mac for the
inbox itself, host Comms in the cloud and keep only BlueBubbles on the Mac: see
[Choose where it runs](hosting.md).
