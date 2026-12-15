import { inject } from 'vitest';
import './context.js';
import { sql, type Database } from '../../src/index.js';

/**
 * Put the database back to the state of a fresh install: every table emptied,
 * then the rows the migrations seed (the built-in roles) restored. Much faster
 * than re-creating the database for each test.
 */
export async function resetDatabase(db: Database): Promise<void> {
  const { rows } = await db.execute<{ tablename: string }>(
    sql`select tablename from pg_tables where schemaname = 'public'`,
  );
  if (!rows.length) return;
  const list = rows.map((r) => `"public"."${r.tablename}"`).join(', ');
  await db.execute(sql.raw(`TRUNCATE ${list} RESTART IDENTITY CASCADE`));

  const seed = JSON.parse(inject('seedRows')) as Record<string, unknown[]>;
  for (const [table, records] of Object.entries(seed)) {
    await db.execute(
      sql`insert into ${sql.identifier(table)} select * from json_populate_recordset(null::${sql.identifier(table)}, ${JSON.stringify(records)}::json)`,
    );
  }
}
