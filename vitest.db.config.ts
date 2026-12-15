import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

const at = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/**
 * Database tests: the send/receive pipeline, auth and migrations against a
 * real Postgres and Redis. See packages/db/test/support/global-setup.ts.
 */
export default defineConfig({
  resolve: {
    alias: {
      // The web app's own import style, so its server code can be tested here.
      '@/': at('./apps/web/src/'),
      'server-only': at('./packages/db/test/support/server-only.ts'),
    },
  },
  test: {
    include: ['packages/**/test/db/**/*.test.ts', 'apps/**/test/db/**/*.test.ts'],
    environment: 'node',
    globalSetup: ['packages/db/test/support/global-setup.ts'],
    setupFiles: ['packages/db/test/support/setup-env.ts'],
    // One database for the whole run, emptied between tests: files take turns.
    fileParallelism: false,
    testTimeout: 15_000,
    hookTimeout: 30_000,
    passWithNoTests: false,
  },
});
