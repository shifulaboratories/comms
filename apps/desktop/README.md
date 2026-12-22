# Comms Desktop

The Comms inbox in its own window, for everyone on the team: Windows, Mac and
Linux. It connects to your team's Comms server, which usually runs on the
office Mac with [Comms for Mac](../mac/README.md).

```
 Office Mac: Comms for Mac (iMessage, database, everything)
      ▲            ▲             ▲
      │            │             │
 Comms Desktop  Comms Desktop  a browser
  (Windows)      (Mac)        (anything)
```

A lighter build of the same app, on the system web view instead of Electron,
is in [`apps/desktop-tauri`](../desktop-tauri/README.md).

## Install

From the [latest release](https://github.com/shifulaboratories/comms/releases/latest):

| Computer | File                                | Then                                                               |
| -------- | ----------------------------------- | ------------------------------------------------------------------ |
| Windows  | `Comms-Desktop-Setup.exe` | Double-click. It installs and opens; no admin password.            |
| Mac      | `Comms-Desktop-Mac.dmg`   | Drag Comms Desktop to Applications and open it.                    |
| Linux    | `.AppImage` (any distro) or `.deb`  | Make the AppImage executable and run it, or `apt install ./….deb`. |

On first launch it lists the Comms servers it finds on your network (Comms
for Mac announces itself), or you paste the link your admin gave you, such as
`http://office-mac.local:3000` or a `https://` Remote access link. Then sign
in as you would in a browser.

Until the release is signed (see below), Windows may say "Windows protected
your PC": click **More info → Run anyway**. On a Mac, open it once from
System Settings → Privacy & Security → **Open Anyway**.

## What it adds over a browser tab

- An unread badge on the taskbar (Windows) or dock (Mac, Linux).
- Notifications keep coming with the window closed: it stays in the tray.
- Opens when you sign in to the computer (a checkbox on the first screen, and
  in the tray menu).
- Finds the office Mac on the Wi-Fi by itself, and reconnects by itself when
  the Mac comes back after a restart.
- Updates itself from GitHub Releases (Windows, Linux AppImage, and signed Mac builds).

It is a thin window onto the server, not a second copy of Comms: nothing is
stored on the computer except the server address and your sign-in cookie.
Links to other sites open in your normal browser. The page gets no access to
the computer beyond notifications, the microphone (voice notes) and the
clipboard.

Magic-link sign-in emails open in your browser, not the app; use a password
or Google/GitHub sign-in in the app.

## Develop

Not part of the pnpm workspace, so the server never installs Electron.

```bash
cd apps/desktop
npm install
npm start                 # run from source
npm test                  # address parsing and server detection
npm run typecheck
npm run dist:linux -- --dir && xvfb-run -a node test/smoke.js dist/linux-unpacked/comms-desktop
```

`npm run dist:win`, `dist:mac` and `dist:linux` build installers into `dist/`
(Windows and Mac installers need to be built on those systems).

## Releases and signing

`.github/workflows/desktop-app.yml` builds all three on every change and,
for a `v*` tag, attaches the installers and the updater's `latest*.yml` files
to that GitHub release, next to the Comms for Mac disk images. The tag sets
the version.

Signing is optional and switches on when the secrets exist:

- **Mac**: the same Developer ID and notarization secrets as Comms for Mac
  (`MACOS_CERTIFICATE_P12`, `MACOS_CERTIFICATE_PASSWORD`, `NOTARY_APPLE_ID`,
  `NOTARY_TEAM_ID`, `NOTARY_PASSWORD`). Self-updating on Mac needs this.
- **Windows**: either a code signing certificate (`WINDOWS_CERTIFICATE_PFX`
  base64 and `WINDOWS_CERTIFICATE_PASSWORD`), or Azure Trusted Signing
  (secrets `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`;
  variables `AZURE_SIGNING_ENDPOINT`, `AZURE_SIGNING_ACCOUNT`,
  `AZURE_SIGNING_PROFILE`, `AZURE_SIGNING_PUBLISHER`). Signed installers show
  your name as publisher; SmartScreen can still warn on a new version until it
  has enough downloads.

Step-by-step account setup and where to paste each value: [docs/signing.md](../../docs/signing.md).
