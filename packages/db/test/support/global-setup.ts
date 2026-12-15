import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import type { TestProject } from 'vitest/node';

/**
 * Database tests run against a REAL Postgres. This makes a throwaway database
 * for the run, applies every migration to it from scratch (the same path a
 * brand-new install takes), and drops it afterwards.
 *
 * Point it at any server you can create databases on:
 *   TEST_DATABASE_URL=postgresql://postgres:postgres@localhost:5432/postgres pnpm test:db
 * DATABASE_URL works too; only its server is used, never its database.
 * Redis is REDIS_URL (or localhost) with database number 15.
 */
const here = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS = join(here, '..', '..', 'migrations');

declare module 'vitest' {
  export interface ProvidedContext {
    databaseUrl: string;
    /** JSON: table name → the rows a freshly migrated database starts with. */
    seedRows: string;
    redisUrl: string;
  }
}

export default async function setup(project: TestProject) {
  const base =
    process.env.TEST_DATABASE_URL ??
    process.env.DATABASE_URL ??
    'postgresql://postgres:postgres@localhost:5432/postgres';
  const name = `comms_test_${process.pid}_${Date.now().toString(36)}`;

  const admin = new pg.Client({ connectionString: withDatabase(base, 'postgres') });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${name}"`);

  const url = withDatabase(base, name);
  const pool = new pg.Pool({ connectionString: url, max: 1 });
  await migrate(drizzle(pool), { migrationsFolder: MIGRATIONS });
  // Rows the migrations themselves insert (the built-in roles), so emptying
  // the database between tests can put them back.
  const seed: Record<string, unknown[]> = {};
  const { rows: tables } = await pool.query<{ tablename: string }>(
    `select tablename from pg_tables where schemaname = 'public'`,
  );
  for (const { tablename } of tables) {
    const { rows } = await pool.query(`select * from "${tablename}"`);
    if (rows.length) seed[tablename] = rows;
  }
  await pool.end();

  project.provide('databaseUrl', url);
  project.provide('seedRows', JSON.stringify(seed));
  // A database number of its own, so a dev's real queue is never touched.
  project.provide('redisUrl', process.env.TEST_REDIS_URL ?? redisDb15(process.env.REDIS_URL));

  return async () => {
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.end();
  };
}

function redisDb15(url = 'redis://localhost:6379'): string {
  const u = new URL(url);
  u.pathname = '/15';
  return u.toString();
}

function withDatabase(url: string, db: string): string {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
}
