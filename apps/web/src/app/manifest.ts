import type { MetadataRoute } from 'next';

/**
 * Makes Comms installable from Chrome, Edge or Safari ("Install Comms…" /
 * "Add to Dock"): its own window, a dock icon with an unread badge, and
 * ⌘-Tab like any other app. People reach Comms on a shared server from their
 * own machines, so this is how it gets to feel native without a desktop build.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/inbox',
    name: 'Comms',
    short_name: 'Comms',
    description: 'A shared team inbox and ticketing platform for iMessage and beyond.',
    start_url: '/inbox',
    scope: '/',
    display: 'standalone',
    background_color: '#17181a',
    theme_color: '#17181a',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      {
        src: '/icons/maskable-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
      { src: '/favicon.svg', sizes: 'any', type: 'image/svg+xml' },
    ],
    shortcuts: [
      { name: 'Assigned to me', url: '/inbox?assignee=me' },
      { name: 'Unassigned', url: '/inbox?assignee=unassigned' },
    ],
  };
}
