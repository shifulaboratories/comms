'use client';

import { useEffect, useState } from 'react';
import { downloads } from '@/lib/site';
import { Check } from '@/components/ui/icons';

type Platform = 'windows' | 'mac' | 'linux' | 'browser';

const PLATFORMS: {
  id: Platform;
  label: string;
  download?: { label: string; href: string; note: string }[];
  steps: string[];
  heads_up?: string;
}[] = [
  {
    id: 'windows',
    label: 'Windows',
    download: [
      {
        label: 'Download for Windows',
        href: downloads.desktopWindows,
        note: 'Windows 10 or 11 · updates itself',
      },
    ],
    steps: [
      'Open the file you downloaded. It installs by itself in a few seconds. No admin password, no wizard.',
      'Comms opens and lists the office Mac if you are on the same Wi-Fi. Click it. Otherwise paste the team link your admin sent you.',
      'Sign in with the account your admin created for you. Leave “Open Comms when I sign in” ticked so you never miss a message.',
    ],
    heads_up:
      'If Windows says “Windows protected your PC”, click More info, then Run anyway. That shows until the app is code-signed.',
  },
  {
    id: 'mac',
    label: 'Mac',
    download: [
      {
        label: 'Download for Mac',
        href: downloads.desktopMac,
        note: 'macOS 12 or later · Apple silicon and Intel',
      },
    ],
    steps: [
      'Open the download and drag Comms Desktop into Applications.',
      'Open it. It lists the office Mac if you are on the same Wi-Fi; click it, or paste the team link your admin sent you.',
      'Sign in with the account your admin created for you.',
    ],
    heads_up:
      'If macOS says it can’t check the app, open System Settings → Privacy & Security and click Open Anyway. You only do this once.',
  },
  {
    id: 'linux',
    label: 'Linux',
    download: [
      {
        label: 'Download AppImage',
        href: downloads.desktopLinuxAppImage,
        note: 'Any distribution · updates itself',
      },
      {
        label: 'Download .deb',
        href: downloads.desktopLinuxDeb,
        note: 'Ubuntu, Debian and friends',
      },
    ],
    steps: [
      'AppImage: make it executable (right-click → Properties → Allow executing) and open it. Or install the .deb with your software center.',
      'Pick the office Mac from the list, or paste the team link your admin sent you.',
      'Sign in with the account your admin created for you.',
    ],
  },
  {
    id: 'browser',
    label: 'Phone or browser',
    steps: [
      'Open the team link your admin sent you in Chrome, Edge or Safari, on any computer or phone.',
      'Sign in with the account your admin created for you.',
      'Optional: install it as an app. Chrome or Edge: the install icon in the address bar. iPhone: Share → Add to Home Screen.',
    ],
  },
];

function detect(): Platform {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|Android/i.test(ua)) return 'browser';
  if (/Windows/i.test(ua)) return 'windows';
  if (/Mac OS X|Macintosh/i.test(ua)) return 'mac';
  if (/Linux|X11/i.test(ua)) return 'linux';
  return 'windows';
}

/**
 * The teammate half of setup: one tab per kind of computer, opened on the
 * one the visitor is using.
 */
export function TeamDownloads() {
  const [active, setActive] = useState<Platform>('windows');
  useEffect(() => setActive(detect()), []);
  const p = PLATFORMS.find((x) => x.id === active)!;

  return (
    <div className="panel overflow-hidden rounded-3xl">
      <div
        role="tablist"
        aria-label="Your computer"
        className="border-line no-scrollbar flex gap-1 overflow-x-auto border-b p-2"
      >
        {PLATFORMS.map((x) => {
          const on = x.id === active;
          return (
            <button
              key={x.id}
              role="tab"
              aria-selected={on}
              onClick={() => setActive(x.id)}
              className={`ease-out-expo shrink-0 rounded-full px-4 py-2 text-[13px] font-medium transition-colors duration-300 ${
                on ? 'bg-white/10 text-white' : 'text-muted-foreground hover:bg-white/5'
              }`}
            >
              {x.label}
            </button>
          );
        })}
      </div>

      <div
        key={active}
        className="grid gap-8 p-6 sm:p-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]"
      >
        <div className="animate-rise space-y-3">
          {p.download ? (
            p.download.map((d, i) => (
              <div key={d.href}>
                <a
                  href={d.href}
                  className={i === 0 ? 'btn-primary h-12 px-6' : 'btn-ghost h-11 px-5'}
                >
                  {d.label}
                </a>
                <p className="text-subtle mt-2 text-[12.5px]">{d.note}</p>
              </div>
            ))
          ) : (
            <p className="text-muted-foreground text-[14px] leading-relaxed">
              Nothing to install. Comms works in any modern browser, and the team link opens it.
            </p>
          )}
          {p.heads_up && (
            <p className="border-line text-muted-foreground mt-4 rounded-2xl border bg-white/[0.02] p-4 text-[13px] leading-relaxed">
              <span className="text-foreground font-medium">Heads up: </span>
              {p.heads_up}
            </p>
          )}
        </div>

        <ol className="space-y-4">
          {p.steps.map((s, i) => (
            <li
              key={i}
              className="animate-rise flex gap-3"
              style={{ ['--delay' as string]: `${i * 90}ms` }}
            >
              <span className="border-line-strong text-foreground grid h-7 w-7 shrink-0 place-items-center rounded-full border text-[12px] font-semibold">
                {i + 1}
              </span>
              <span className="text-muted-foreground pt-0.5 text-[14px] leading-relaxed">{s}</span>
            </li>
          ))}
          <li className="text-success/90 flex items-center gap-2 pl-10 text-[13px]">
            <Check className="h-3.5 w-3.5" /> That’s it. New messages show up with a notification.
          </li>
        </ol>
      </div>
    </div>
  );
}
