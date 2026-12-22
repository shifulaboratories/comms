import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** @type {import('next').NextConfig} */
const nextConfig = {
  // NOTE: no `output: 'standalone'` — the Docker runtime stage ships the whole
  // workspace (including node_modules), and railway.json starts the app with
  // `next start`, which Next.js refuses to serve from a standalone build.
  // Trace files from the monorepo root so workspace deps resolve correctly.
  outputFileTracingRoot: path.join(__dirname, '../../'),
  eslint: { ignoreDuringBuilds: true },
  // Keep native/node-only libs external to the bundle (used only in server code).
  serverExternalPackages: [
    'pg',
    'bullmq',
    'ioredis',
    '@aws-sdk/client-s3',
    'nodemailer',
    '@anthropic-ai/sdk',
    '@node-rs/bcrypt',
  ],
  // Baseline hardening for every response. Framing is refused outright so
  // the OAuth consent screen ("Allow") and settings can't be clickjacked.
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), geolocation=(), payment=()' },
        ],
      },
      {
        // Attachments send their own, stricter CSP (sandboxed, no scripts);
        // don't stack a second policy on top of it.
        source: '/((?!api/attachments/).*)',
        headers: [{ key: 'Content-Security-Policy', value: "frame-ancestors 'none'" }],
      },
    ];
  },
  experimental: {
    serverActions: { bodySizeLimit: '25mb' },
    // Keep a visited conversation in the client router cache for 30s, so
    // flicking back to the thread you just left is instant. Realtime keeps
    // it current: messages are patched in, and anything that changes the
    // page's own data triggers router.refresh(), which clears this cache.
    staleTimes: { dynamic: 30 },
  },
};

export default nextConfig;
