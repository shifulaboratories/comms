/**
 * Every externally-visible string the site depends on, in one place.
 *
 * The marketing site and the app get deployed on different days by different
 * pipelines, so anything shared between them is copied here deliberately rather
 * than imported. One file to edit when the domain or the repo moves.
 */
export const site = {
  name: 'Comms',
  tagline: 'A shared team inbox for iMessage, with a help desk built in.',
  description:
    'Share an iMessage number across your team, assign conversations as tickets, use macros, and reply together. Open source and self-hostable, or set up and extended for your organization by us.',
  /** Set NEXT_PUBLIC_SITE_URL at build time; the fallback keeps local dev working. */
  url: process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3001',
  github: 'https://github.com/shifulaboratories/comms',
  docs: 'https://github.com/shifulaboratories/comms#readme',
  license: 'https://github.com/shifulaboratories/comms/blob/main/LICENSE',
  /** The step-by-step setup guide in the repo (the site's /setup page mirrors it). */
  setupDoc: 'https://github.com/shifulaboratories/comms/blob/main/docs/setup.md',
  releases: 'https://github.com/shifulaboratories/comms/releases/latest',
  /** Where every "Get in touch" button goes. */
  contact: '/contact',
  /** Set NEXT_PUBLIC_CONTACT_EMAIL at build time to route enquiries elsewhere. */
  email: process.env.NEXT_PUBLIC_CONTACT_EMAIL ?? 'hello@comms.support',
} as const;

/**
 * Direct links to the installers on the latest GitHub release. CI attaches a
 * copy of each without the version in its name (see the "Names for direct
 * download links" steps in .github/workflows), which is what makes these work.
 */
const latest = `${site.releases}/download`;
export const downloads = {
  macServerAppleSilicon: `${latest}/Comms-for-Mac-Apple-Silicon.dmg`,
  macServerIntel: `${latest}/Comms-for-Mac-Intel.dmg`,
  desktopWindows: `${latest}/Comms-Desktop-Setup.exe`,
  desktopMac: `${latest}/Comms-Desktop-Mac.dmg`,
  desktopLinuxAppImage: `${latest}/Comms-Desktop-Linux.AppImage`,
  desktopLinuxDeb: `${latest}/Comms-Desktop-Linux.deb`,
} as const;

export const nav = [
  { label: 'Product', href: '/#product' },
  { label: 'Features', href: '/#features' },
  { label: 'Set up', href: '/setup' },
  { label: 'Pricing', href: '/pricing' },
  { label: 'Blog', href: '/blog' },
] as const;
