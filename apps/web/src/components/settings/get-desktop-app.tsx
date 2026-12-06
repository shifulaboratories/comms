'use client';

import { useEffect, useState } from 'react';

const RELEASES = 'https://github.com/shifulaboratories/comms/releases/latest/download';

const DOWNLOADS = {
  windows: { label: 'Download for Windows', href: `${RELEASES}/Comms-Desktop-Setup.exe` },
  mac: { label: 'Download for Mac', href: `${RELEASES}/Comms-Desktop-Mac.dmg` },
  linux: { label: 'Download for Linux', href: `${RELEASES}/Comms-Desktop-Linux.AppImage` },
} as const;

type Desktop = keyof typeof DOWNLOADS;

function detect(): Desktop | null {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|Android/i.test(ua)) return null;
  if (/Windows/i.test(ua)) return 'windows';
  if (/Macintosh|Mac OS X/i.test(ua)) return 'mac';
  if (/Linux|X11/i.test(ua)) return 'linux';
  return null;
}

/**
 * Points browser users at Comms Desktop (apps/desktop): notifications with
 * the window closed and an unread badge. Hidden inside the app itself and on
 * phones.
 */
export function GetDesktopApp() {
  const [os, setOs] = useState<Desktop | null>(null);
  useEffect(() => {
    if ((window as Window & { commsDesktop?: unknown }).commsDesktop) return;
    setOs(detect());
  }, []);
  if (!os) return null;
  const main = DOWNLOADS[os];
  return (
    <div className="bg-muted/30 flex flex-wrap items-center justify-between gap-3 rounded-md border p-3">
      <div>
        <p className="text-sm font-medium">Get the desktop app</p>
        <p className="text-muted-foreground text-xs">
          Notifications even with the window closed, and an unread badge on your taskbar or dock.
        </p>
      </div>
      <div className="flex items-center gap-3 text-xs">
        <a
          href={main.href}
          className="bg-primary text-primary-foreground rounded-md px-3 py-1.5 font-medium hover:opacity-90"
        >
          {main.label}
        </a>
        {(Object.keys(DOWNLOADS) as Desktop[])
          .filter((k) => k !== os)
          .map((k) => (
            <a key={k} href={DOWNLOADS[k].href} className="text-muted-foreground hover:underline">
              {k === 'mac' ? 'Mac' : k === 'linux' ? 'Linux' : 'Windows'}
            </a>
          ))}
      </div>
    </div>
  );
}
