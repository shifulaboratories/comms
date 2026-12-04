import type { Metadata, Viewport } from 'next';
import { Inter, JetBrains_Mono } from 'next/font/google';
import './globals.css';
import { Providers } from '@/components/providers';
import { ThemeScript } from '@/components/app/theme-provider';
import { Toaster } from '@/components/ui/sonner';

/*
 * Fonts are self-hosted at build time by next/font — no runtime request to
 * Google, no layout shift. `variable` feeds --font-sans / --font-mono, which
 * tailwind.config.ts maps onto font-sans / font-mono.
 */
const inter = Inter({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-sans',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-mono',
});

export const metadata: Metadata = {
  title: 'Comms',
  description: 'A shared team inbox and ticketing platform for iMessage and beyond.',
  icons: { icon: '/favicon.svg', apple: '/icons/apple-touch-icon.png' },
  // "Add to Dock" in Safari and "Add to Home Screen" on iOS open Comms in
  // its own window rather than a browser tab.
  appleWebApp: { capable: true, title: 'Comms', statusBarStyle: 'default' },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f7f7f8' },
    { media: '(prefers-color-scheme: dark)', color: '#17181a' },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${inter.variable} ${jetbrainsMono.variable}`}
    >
      <head>
        <ThemeScript />
      </head>
      <body className="bg-background text-foreground min-h-screen font-sans">
        <Providers>{children}</Providers>
        <Toaster />
      </body>
    </html>
  );
}
