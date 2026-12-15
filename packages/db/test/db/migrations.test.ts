import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { getTableConfig, PgTable } from 'drizzle-orm/pg-core';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import * as schema from '../../src/schema/index.js';
import { EXPECTED_MIGRATION_COUNT } from '../../src/migrations-meta.js';

const here = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS = join(here, '..', '..', 'migrations');

/**
 * The global setup already ran every migration on an empty database, exactly
 * as a new install does. These check the result matches the code.
 */
describe('migrations, applied to an empty database', () => {
  let pool: pg.Pool;

  beforeAll(() => {
    pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
  });
  afterAll(() => pool.end());

  it('records every migration in the journal', async () => {
    const { rows } = await pool.query(
      'select count(*)::int as n from drizzle.__drizzle_migrations',
    );
    const journal = JSON.parse(readFileSync(join(MIGRATIONS, 'meta', '_journal.json'), 'utf8')) as {
      entries: unknown[];
    };
    expect(rows[0].n).toBe(journal.entries.length);
    expect(rows[0].n).toBe(EXPECTED_MIGRATION_COUNT);
  });

  it('creates every table and column the schema declares', async () => {
    // A column added to the schema without `pnpm db:generate` works in
    // development (db:push) and then fails on every real install.
    const { rows } = await pool.query<{ table_name: string; column_name: string }>(
      `select table_name, column_name from information_schema.columns where table_schema = 'public'`,
    );
    const actual = new Map<string, Set<string>>();
    for (const r of rows) {
      if (!actual.has(r.table_name)) actual.set(r.table_name, new Set());
      actual.get(r.table_name)!.add(r.column_name);
    }

    const missing: string[] = [];
    const tables = Object.values(schema).filter((v): v is PgTable => v instanceof PgTable);
    expect(tables.length).toBeGreaterThan(10);
    for (const table of tables) {
      const cfg = getTableConfig(table);
      if (cfg.schema && cfg.schema !== 'public') continue;
      const cols = actual.get(cfg.name);
      if (!cols) {
        missing.push(`table ${cfg.name}`);
        continue;
      }
      for (const col of cfg.columns) {
        if (!cols.has(col.name)) missing.push(`${cfg.name}.${col.name}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it('is a no-op when run again (every boot runs it)', async () => {
    const before = await pool.query('select count(*)::int as n from drizzle.__drizzle_migrations');
    await migrate(drizzle(pool), { migrationsFolder: MIGRATIONS });
    const after = await pool.query('select count(*)::int as n from drizzle.__drizzle_migrations');
    expect(after.rows[0].n).toBe(before.rows[0].n);
  });
});
