import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/**/test/**/*.test.ts', 'apps/**/test/**/*.test.ts'],
    // Tests that need a real Postgres + Redis run separately: `pnpm test:db`.
    exclude: ['**/node_modules/**', '**/test/db/**'],
    environment: 'node',
    passWithNoTests: false,
  },
});
