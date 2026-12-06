import type { Metadata } from 'next';
import Link from 'next/link';
import { downloads, site } from '@/lib/site';
import { TeamDownloads } from '@/components/setup/team-downloads';
import { Arrow, Check } from '@/components/ui/icons';

export const metadata: Metadata = {
  title: 'Set up Comms',
  description:
    'A step-by-step guide: turn the Mac that has your iMessage into your team inbox, then get everyone on Windows, Mac, Linux or a phone connected.',
};

/**
 * The guided setup. It follows the Comms for Mac setup screens one for one
 * (apps/mac/Sources/CommsMac/SetupView.swift), so what people read here is
 * what they see in the app. Keep the two, and docs/setup.md, in step.
 */
const BEFORE = [
  'A Mac that can stay on. A Mac mini is ideal. macOS 13 or later.',
  'The Apple ID (phone number or email) your customers already text.',
  'The Mac’s login password, for two settings macOS protects.',
  'About ten minutes.',
];

const MAC_STEPS: {
  title: string;
  screen: string;
  body: string;
  points?: string[];
  tip?: string;
}[] = [
  {
    title: 'Install Comms for Mac',
    screen: 'Welcome',
    body: 'Open the download, drag Comms into Applications, and open it. A speech-bubble icon appears in the menu bar and setup starts.',
    tip: 'macOS says it can’t check the app? Open System Settings → Privacy & Security and click Open Anyway. Once only.',
  },
  {
    title: 'Sign the Mac in to iMessage',
    screen: 'iMessage',
    body: 'Comms sends and receives through the Messages app on this Mac. Click Open Messages and sign in with the shared Apple ID.',
    points: [
      'In Messages → Settings → iMessage, tick the number or email customers text.',
      'Send yourself a test message.',
    ],
  },
  {
    title: 'Install BlueBubbles with one click',
    screen: 'BlueBubbles',
    body: 'BlueBubbles is the free, open-source app that lets Comms read and send iMessages. Click Install BlueBubbles; Comms downloads it and opens it for you.',
    points: [
      'Turn on Full Disk Access when BlueBubbles asks. macOS opens the right page; flip the switch.',
      'Choose any server password. You don’t need to remember it: Comms reads it.',
      'Comms ticks green when it can see BlueBubbles.',
    ],
  },
  {
    title: 'Keep it running',
    screen: 'Stay on',
    body: 'Messages only flow while the Mac is on. One screen sets the Mac to open Comms at startup, stay awake, and turn back on after a power cut.',
    tip: 'Also turn on automatic login (Users & Groups) so a restart never waits for a password.',
  },
  {
    title: 'Start Comms and create your account',
    screen: 'Start',
    body: 'Comms starts its database and server (the first start takes about a minute). Click Open Comms and create the admin account.',
    points: [
      'A card says “BlueBubbles is ready on this Mac”. Click Connect: everything is filled in.',
      'Your iMessage history appears in the inbox.',
    ],
  },
  {
    title: 'Invite your team',
    screen: 'Your team',
    body: 'In Comms, Settings → People → Invite teammate gives each person a link where they choose their own password, with the app downloads in the same message. The app’s last screen has the team link and a QR code for phones.',
    tip: 'Want to use Comms away from the office, or from Claude and ChatGPT? Turn on Remote access in the menu bar app’s Settings for a free https link.',
  },
];

const PROBLEMS = [
  {
    q: 'Comms Desktop doesn’t list the office Mac',
    a: 'It only finds Macs on the same network. Paste the team link instead (the menu bar app shows it, e.g. http://office-mac.local:3000). From another network, turn on Remote access on the Mac and use that link.',
  },
  {
    q: 'Messages stopped arriving',
    a: 'Click the menu bar icon on the office Mac: each part shows a green dot when it’s running. If BlueBubbles is red, open it and make sure it’s started and still has Full Disk Access. Restart from the same menu fixes most things.',
  },
  {
    q: 'The Mac went to sleep or restarted',
    a: 'Comms starts again by itself when the Mac starts, if “Open Comms when this Mac starts” and automatic login are on. Both are on the Stay on step, and in Settings later.',
  },
  {
    q: 'Can Windows run the whole thing instead of a Mac?',
    a: 'No. iMessage only works on a Mac, so Comms lives there. Windows, Linux and phones connect to it. If you’d rather not keep a Mac running Comms, host Comms in the cloud and keep only BlueBubbles on the Mac.',
  },
  {
    q: 'How do I back it up?',
    a: 'Turn on Time Machine on the office Mac. Everything Comms keeps is in one folder, which Time Machine copies safely while Comms runs.',
  },
];

export default function SetupPage() {
  return (
    <>
      {/* ── Intro ──────────────────────────────────────────────────────── */}
      <section className="relative overflow-hidden pb-16 pt-32 sm:pt-40">
        <div
          aria-hidden
          className="dots pointer-events-none absolute inset-0 [mask-image:radial-gradient(ellipse_at_top,#000,transparent_65%)]"
        />
        <div className="container relative text-center">
          <p className="eyebrow animate-rise mx-auto">Setup guide · about ten minutes</p>
          <h1
            className="text-gradient animate-rise mx-auto mt-7 max-w-[18ch] text-[40px] leading-[1.02] sm:text-6xl"
            style={{ ['--delay' as string]: '80ms' }}
          >
            Set up Comms, start to finish.
          </h1>
          <p
            className="animate-rise text-muted-foreground mx-auto mt-6 max-w-[56ch] text-[17px] leading-relaxed"
            style={{ ['--delay' as string]: '200ms' }}
          >
            Two parts. Once, on the Mac that has your iMessage: one app runs everything. Then
            everyone else installs the team app or opens a link. No Terminal, no accounts to rent.
          </p>
          <div
            className="animate-rise mx-auto mt-10 grid max-w-3xl gap-3 text-left sm:grid-cols-2"
            style={{ ['--delay' as string]: '320ms' }}
          >
            <JumpCard
              href="#office-mac"
              n="1"
              title="The office Mac"
              body="Install Comms for Mac. Done once, by whoever sets it up."
            />
            <JumpCard
              href="#team"
              n="2"
              title="Everyone on the team"
              body="Windows, Mac, Linux or a phone. A minute each."
            />
          </div>
        </div>
      </section>

      {/* ── Part 1: the office Mac ─────────────────────────────────────── */}
      <section id="office-mac" className="container scroll-mt-24 py-16 sm:py-24">
        <PartHead
          n="1"
          title="Turn the office Mac into your team inbox"
          body="Comms for Mac bundles the database, the message queue and Comms itself, installs BlueBubbles for iMessage, and keeps it all running. Six short screens walk you through it."
        />

        <div className="mt-12 grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)] lg:gap-12">
          <aside className="space-y-6 lg:sticky lg:top-28 lg:self-start">
            <div className="panel rounded-3xl p-6">
              <p className="text-[14px] font-medium">Before you start</p>
              <ul className="mt-4 space-y-3">
                {BEFORE.map((b) => (
                  <li key={b} className="text-muted-foreground flex gap-2.5 text-[13.5px]">
                    <Check className="text-success mt-1 h-3.5 w-3.5 shrink-0" />
                    {b}
                  </li>
                ))}
              </ul>
            </div>
            <div className="panel rounded-3xl p-6">
              <p className="text-[14px] font-medium">Download Comms for Mac</p>
              <div className="mt-4 flex flex-col gap-2.5">
                <a href={downloads.macServerAppleSilicon} className="btn-primary h-11">
                  Apple silicon (M1 and later)
                </a>
                <a href={downloads.macServerIntel} className="btn-ghost h-11">
                  Intel Mac
                </a>
              </div>
              <p className="text-subtle mt-3 text-[12.5px] leading-relaxed">
                Not sure? Apple menu → About This Mac. “Chip: Apple M…” means Apple silicon.
              </p>
            </div>
          </aside>

          <ol className="relative space-y-4">
            <span
              aria-hidden
              className="bg-line absolute bottom-6 left-[19px] top-6 w-px sm:left-[23px]"
            />
            {MAC_STEPS.map((s, i) => (
              <li key={s.title} data-reveal className="relative flex gap-4 sm:gap-5">
                <span className="border-line-strong bg-background relative z-10 grid h-10 w-10 shrink-0 place-items-center rounded-full border text-[13px] font-semibold sm:h-12 sm:w-12 sm:text-[14px]">
                  {i + 1}
                </span>
                <div className="panel flex-1 rounded-3xl p-5 sm:p-6">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="text-[16px] font-semibold">{s.title}</h3>
                    <span className="text-subtle font-mono text-[11.5px]">screen: {s.screen}</span>
                  </div>
                  <p className="text-muted-foreground mt-2 text-[14px] leading-relaxed">{s.body}</p>
                  {s.points && (
                    <ul className="mt-3 space-y-2">
                      {s.points.map((p) => (
                        <li key={p} className="text-muted-foreground flex gap-2.5 text-[13.5px]">
                          <span className="bg-accent mt-[9px] h-1 w-1 shrink-0 rounded-full" />
                          {p}
                        </li>
                      ))}
                    </ul>
                  )}
                  {s.tip && (
                    <p className="border-line text-muted-foreground mt-4 rounded-2xl border bg-white/[0.02] px-4 py-3 text-[13px] leading-relaxed">
                      {s.tip}
                    </p>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* ── Part 2: the team ───────────────────────────────────────────── */}
      <section
        id="team"
        className="border-line scroll-mt-24 border-y bg-[rgb(var(--surface-sunken))] py-16 sm:py-24"
      >
        <div className="container">
          <PartHead
            n="2"
            title="Get everyone else connected"
            body="Teammates don’t install a server. Comms Desktop is the inbox in its own window, with an unread badge and notifications, and it finds the office Mac by itself on your Wi-Fi."
          />
          <div data-reveal className="mt-12">
            <TeamDownloads />
          </div>
        </div>
      </section>

      {/* ── Troubleshooting ────────────────────────────────────────────── */}
      <section className="container py-16 sm:py-24">
        <div className="grid gap-10 lg:grid-cols-[1fr_1.5fr]">
          <div data-reveal className="max-w-md">
            <p className="text-accent-soft text-[13px] font-medium">If something’s off</p>
            <h2 className="text-gradient mt-3 text-[30px] leading-[1.05] sm:text-4xl">
              Common snags.
            </h2>
            <p className="text-muted-foreground mt-5 text-[15px] leading-relaxed">
              Still stuck?{' '}
              <a
                href={`${site.github}/issues`}
                target="_blank"
                rel="noreferrer"
                className="text-foreground underline decoration-white/20 underline-offset-4 hover:decoration-white/60"
              >
                Open an issue
              </a>{' '}
              or{' '}
              <Link
                href={site.contact}
                className="text-foreground underline decoration-white/20 underline-offset-4 hover:decoration-white/60"
              >
                have us set it up
              </Link>
              .
            </p>
          </div>
          <div data-reveal className="border-line divide-y divide-white/[0.08] border-y">
            {PROBLEMS.map((f) => (
              <details key={f.q} className="group">
                <summary className="flex cursor-pointer items-center justify-between gap-6 py-5 text-[15px] font-medium transition-colors hover:text-white">
                  {f.q}
                  <span className="faq-icon border-line text-muted-foreground ease-out-expo grid h-7 w-7 shrink-0 place-items-center rounded-full border transition-transform duration-500">
                    +
                  </span>
                </summary>
                <p className="text-muted-foreground max-w-[60ch] pb-5 text-[14px] leading-relaxed">
                  {f.a}
                </p>
              </details>
            ))}
          </div>
        </div>
      </section>

      {/* ── Other ways ─────────────────────────────────────────────────── */}
      <section className="container pb-20">
        <div data-reveal className="panel rounded-[28px] p-7 sm:p-10">
          <div className="flex flex-col justify-between gap-6 sm:flex-row sm:items-center">
            <div>
              <h2 className="text-[20px] font-semibold">Rather host it in the cloud?</h2>
              <p className="text-muted-foreground mt-2 max-w-[60ch] text-[14px] leading-relaxed">
                Comms also runs on Railway, Cloudflare or any Docker host, with BlueBubbles on a Mac
                for iMessage. The same team app connects to it.
              </p>
            </div>
            <div className="flex shrink-0 flex-wrap gap-2.5">
              <Link href="/#deploy" className="btn-ghost h-11 px-5">
                Cloud options
              </Link>
              <a
                href={site.setupDoc}
                target="_blank"
                rel="noreferrer"
                className="btn-ghost h-11 px-5"
              >
                Guide on GitHub <Arrow className="h-4 w-4" />
              </a>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}

function JumpCard({
  href,
  n,
  title,
  body,
}: {
  href: string;
  n: string;
  title: string;
  body: string;
}) {
  return (
    <a
      href={href}
      className="panel ease-out-expo group flex items-start gap-4 rounded-3xl p-5 transition-transform duration-500 hover:-translate-y-0.5"
    >
      <span className="bg-accent/15 text-accent-soft grid h-9 w-9 shrink-0 place-items-center rounded-full text-[14px] font-semibold">
        {n}
      </span>
      <span>
        <span className="flex items-center gap-1.5 text-[15px] font-medium">
          {title}
          <Arrow className="h-3.5 w-3.5 opacity-50 transition-opacity group-hover:opacity-100" />
        </span>
        <span className="text-muted-foreground mt-1 block text-[13.5px] leading-relaxed">
          {body}
        </span>
      </span>
    </a>
  );
}

function PartHead({ n, title, body }: { n: string; title: string; body: string }) {
  return (
    <div data-reveal className="max-w-2xl">
      <p className="text-accent-soft text-[13px] font-medium">Part {n}</p>
      <h2 className="text-gradient mt-3 text-[32px] leading-[1.05] sm:text-[44px]">{title}</h2>
      <p className="text-muted-foreground mt-5 text-[16px] leading-relaxed">{body}</p>
    </div>
  );
}
