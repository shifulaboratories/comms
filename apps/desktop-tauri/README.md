# Comms Desktop (Tauri)

The same team app as [Comms Desktop](../desktop/README.md), built on
[Tauri](https://tauri.app) instead of Electron. It uses the web view the
computer already has (Edge WebView2 on Windows, Safari's WebKit on the Mac,
WebKitGTK on Linux) instead of shipping its own Chromium, so the download is a
few MB instead of ~100.

Both apps live side by side while we check memory use on real Windows and Mac
machines (on Linux, WebKitGTK used more RAM than Electron). When the Tauri one
holds up, it replaces `apps/desktop` and takes over the `Comms-Desktop-*`
download names.

## Install

From the [latest release](https://github.com/shifulaboratories/comms/releases/latest):

| Computer | File                                      | Then                                                       |
| -------- | ----------------------------------------- | ---------------------------------------------------------- |
| Windows  | `Comms-Desktop-Tauri-Setup.exe`           | Double-click. It installs for you only; no admin prompt.   |
| Mac      | `Comms-Desktop-Tauri-Mac.dmg`             | Drag Comms Desktop to Applications and open it.            |
| Linux    | `Comms-Desktop-Tauri-Linux.AppImage`/.deb | Make the AppImage executable and run it, or `apt install`. |

It installs as its own app (`com.shifulaboratories.comms.desktop.tauri`), so
it can sit next to the Electron one. Unsigned builds get the same
SmartScreen / Gatekeeper warnings as the Electron app's: **More info → Run
anyway** on Windows, **Open Anyway** in System Settings → Privacy & Security
on a Mac.

## What it does (the same as the Electron app)

- First run lists the Comms servers on the network (`_comms._tcp`, which Comms
  for Mac announces), or takes a pasted address or invite link and opens the
  page it points at. Remembers the last five servers.
- Unread badge: the dock (Mac, Linux) or a red count on the taskbar icon
  (Windows), from the web app's `window.commsDesktop.setBadge`.
- Native notifications for new customer messages, including with the window
  closed: closing the window keeps Comms in the tray (Windows, Linux) or dock.
- "Open when I sign in" (first screen and the menu); started that way it
  stays in the tray until clicked.
- When the server stops answering, an offline screen that reconnects by
  itself every 10 seconds.
- Links to other sites, `mailto:` and `tel:` open in the normal browser /
  apps. One instance: opening it again brings the window forward.
- Mac menu bar with Edit (⌘C / ⌘V), Reload, zoom, Back / Forward. Windows and
  Linux have no menu bar (the Electron app hid it too); the tray menu has
  Open, Change server, Open when I sign in, Check for updates and Quit.

The page can call only three things (`set_badge`, `focus_window`, `notify`),
granted to remote pages in `src-tauri/capabilities/server.json`, and each
checks that the caller is the server you connected to. The connect and
offline screens get their own five commands, which server pages can't call.

### Differences from the Electron app

- **Updates**: it checks GitHub Releases every six hours, says so once per
  new version, and **Check for updates…** offers the download. It doesn't
  install by itself yet: Tauri's updater needs a signing key pair
  (`TAURI_SIGNING_PRIVATE_KEY` secret + public key in `tauri.conf.json`),
  which is the next step.
- **Clicking a notification** brings Comms forward (the OS does that) but
  doesn't jump to that conversation: Tauri's desktop notifications don't
  report clicks.
- **Permissions**: the system web view asks for the microphone itself the
  first time you record a voice note, instead of the app allowing it silently
  for the Comms server only.

## Develop

Needs Rust (stable) and Node 22. On Linux also:
`sudo apt install libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libxdo-dev`.
Not part of the pnpm workspace, so the server never installs the Tauri CLI.

```bash
cd apps/desktop-tauri
npm install
npm start                      # run from source (tauri dev)
npm test                       # address parsing, server detection, settings, badge
npm run build                  # installers for this computer into src-tauri/target/release/bundle
xvfb-run -a node test/smoke.js src-tauri/target/release/comms-desktop   # Linux
```

`COMMS_SERVER=office-mac.local npm start` connects on first run without the
connect screen (handy for install scripts, and what the smoke test uses).

The connect and offline pages in `src/` are copies of the Electron app's, plus
`bridge.js`, which gives them the same `window.commsConnect` the Electron
preload did. The Rust side is `src-tauri/src/`: `servers.rs` (finding and
checking a server, ported from `servers.js` with its tests), `settings.rs`,
`badge.rs` (the Windows taskbar count) and `lib.rs` (window, tray, menus,
commands). `npm run icons` regenerates the icons from the Electron app's.

## Releases and signing

`.github/workflows/desktop-tauri.yml` tests, then builds Windows (NSIS), Mac
(universal .dmg) and Linux (AppImage, .deb) on every change, smoke-tests the
Linux build, and attaches the installers to `v*` releases. The tag sets the
version.

Mac builds are signed ad hoc. For Developer ID signing and notarization, add
the Comms for Mac secrets (`MACOS_CERTIFICATE_P12`,
`MACOS_CERTIFICATE_PASSWORD`, `NOTARY_APPLE_ID`, `NOTARY_TEAM_ID`,
`NOTARY_PASSWORD`) and the repository variable `MACOS_SIGNING_IDENTITY`
(the certificate's name, `Developer ID Application: … (TEAMID)`). Windows
signing isn't wired up yet; see [docs/signing.md](../../docs/signing.md) for
the account side.
