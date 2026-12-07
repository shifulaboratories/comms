#!/usr/bin/env node
/**
 * Helpers for the "upgrade from every release" test (see upgrade-from-releases.sh).
 *
 *   node db-tools.mjs seed     Put a row in every table of whatever schema is there,
 *                              filling every column it can, and print row counts.
 *   node db-tools.mjs counts   Print row counts per table.
 *   node db-tools.mjs schema   Print a normalized description of the schema
 *                              (columns, constraints, indexes, enums) for diffing.
 *
 * The seeder knows nothing about Comms' tables: it reads the schema the old
 * release created, so it works for any past version without fixtures that
 * rot. Data in every column is what catches the migrations that only fail on
 * a real install: a NOT NULL column with no default, a narrowed type, a new
 * unique index, an enum value that was renamed.
 */
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const require = createRequire(
  join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'packages', 'db', 'package.json'),
);
const pg = require('pg');

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is required');
const client = new pg.Client({ connectionString: url });
await client.connect();

const q = async (text, params = []) => (await client.query(text, params)).rows;

async function tables() {
  return (
    await q(`select table_name from information_schema.tables
             where table_schema = 'public' and table_type = 'BASE TABLE' order by table_name`)
  ).map((r) => r.table_name);
}

async function counts() {
  const out = {};
  for (const t of await tables()) {
    out[t] = Number((await q(`select count(*)::int as n from "${t}"`))[0].n);
  }
  return out;
}

async function schema() {
  const columns = await q(`
    select table_name, column_name, data_type, udt_name, is_nullable, column_default, character_maximum_length
    from information_schema.columns where table_schema = 'public'
    order by table_name, column_name`);
  const constraints = await q(`
    select conrelid::regclass::text as table_name, conname, pg_get_constraintdef(oid) as def
    from pg_constraint where connamespace = 'public'::regnamespace
    order by 1, 2`);
  const indexes = await q(`
    select tablename, indexname, indexdef from pg_indexes where schemaname = 'public' order by 1, 2`);
  const enums = await q(`
    select t.typname, array_agg(e.enumlabel::text order by e.enumsortorder) as labels
    from pg_type t join pg_enum e on e.enumtypid = t.oid
    join pg_namespace n on n.oid = t.typnamespace where n.nspname = 'public'
    group by t.typname order by 1`);
  return { columns, constraints, indexes, enums };
}

async function seed() {
  const cols = await q(`
    select c.table_name, c.column_name, c.udt_name, c.data_type, c.is_nullable = 'YES' as nullable,
           c.column_default is not null as has_default, c.is_identity = 'YES' as identity,
           c.is_generated = 'ALWAYS' as generated, c.character_maximum_length as maxlen
    from information_schema.columns c
    join information_schema.tables t on t.table_name = c.table_name and t.table_schema = c.table_schema
    where c.table_schema = 'public' and t.table_type = 'BASE TABLE'
    order by c.table_name, c.ordinal_position`);
  const fks = await q(`
    select conrelid::regclass::text as tbl, confrelid::regclass::text as ref,
           (select array_agg(attname::text order by k.ord) from unnest(conkey) with ordinality k(n, ord)
              join pg_attribute a on a.attrelid = conrelid and a.attnum = k.n) as cols,
           (select array_agg(attname::text order by k.ord) from unnest(confkey) with ordinality k(n, ord)
              join pg_attribute a on a.attrelid = confrelid and a.attnum = k.n) as refcols
    from pg_constraint where contype = 'f' and connamespace = 'public'::regnamespace`);
  const enumRows = await q(`
    select t.typname, array_agg(e.enumlabel::text order by e.enumsortorder) as labels
    from pg_type t join pg_enum e on e.enumtypid = t.oid group by t.typname`);
  const enums = new Map(enumRows.map((r) => [r.typname, r.labels]));

  const byTable = new Map();
  for (const c of cols) {
    if (!byTable.has(c.table_name)) byTable.set(c.table_name, []);
    byTable.get(c.table_name).push(c);
  }
  const strip = (s) => s.replace(/^"|"$/g, '');
  const fkByTable = new Map();
  for (const fk of fks) {
    const t = strip(fk.tbl);
    if (!fkByTable.has(t)) fkByTable.set(t, []);
    fkByTable.get(t).push({ ...fk, ref: strip(fk.ref) });
  }

  // Parents before children.
  const order = [];
  const seen = new Set();
  const visit = (t, stack = new Set()) => {
    if (seen.has(t) || stack.has(t)) return;
    stack.add(t);
    for (const fk of fkByTable.get(t) ?? []) if (fk.ref !== t) visit(fk.ref, stack);
    stack.delete(t);
    seen.add(t);
    order.push(t);
  };
  for (const t of byTable.keys()) visit(t);

  const inserted = new Map(); // table -> row
  const skipped = [];
  for (const table of order) {
    const existing = await q(`select * from "${table}" limit 1`);
    if (existing.length) {
      inserted.set(table, existing[0]);
      continue;
    }
    const fkCols = new Map();
    for (const fk of fkByTable.get(table) ?? []) {
      const parent = inserted.get(fk.ref);
      fk.cols.forEach((col, i) =>
        fkCols.set(col, parent && fk.ref !== table ? parent[fk.refcols[i]] : undefined),
      );
    }
    const attempt = async (fillOptional) => {
      const names = [];
      const values = [];
      for (const c of byTable.get(table)) {
        if (c.generated || c.identity) continue;
        if (fkCols.has(c.column_name)) {
          const v = fkCols.get(c.column_name);
          if (v === undefined) continue;
          names.push(c.column_name);
          values.push(v);
          continue;
        }
        if (c.has_default && !fillOptional) continue;
        if (c.nullable && !fillOptional) continue;
        if (c.has_default && /^(id|created_at|updated_at)$/.test(c.column_name)) continue;
        const v = sample(c, table, enums);
        if (v === undefined) continue;
        names.push(c.column_name);
        values.push(v);
      }
      const sql = names.length
        ? `insert into "${table}" (${names.map((n) => `"${n}"`).join(', ')}) values (${values.map((_, i) => `$${i + 1}`).join(', ')}) returning *`
        : `insert into "${table}" default values returning *`;
      return (await q(sql, values))[0];
    };
    try {
      inserted.set(table, await attempt(true));
    } catch {
      try {
        inserted.set(table, await attempt(false));
      } catch (err) {
        skipped.push(`${table}: ${err.message}`);
      }
    }
  }
  if (skipped.length)
    console.error(`seed: skipped ${skipped.length} table(s):\n  ${skipped.join('\n  ')}`);
  return counts();
}

function sample(c, table, enums) {
  const u = c.udt_name;
  if (enums.has(u)) return enums.get(u)[0];
  if (u.startsWith('_')) return '{}';
  switch (u) {
    case 'text':
    case 'varchar':
    case 'bpchar':
    case 'citext': {
      const s = /email/.test(c.column_name)
        ? `seed.${table}@example.com`
        : `seed_${table}_${c.column_name}`;
      return c.maxlen ? s.slice(0, c.maxlen) : s;
    }
    case 'int2':
    case 'int4':
    case 'int8':
    case 'numeric':
    case 'float4':
    case 'float8':
      return 1;
    case 'bool':
      return true;
    case 'timestamptz':
    case 'timestamp':
    case 'date':
      return new Date().toISOString();
    case 'time':
    case 'timetz':
      return '12:00:00';
    case 'interval':
      return '1 hour';
    case 'json':
    case 'jsonb':
      return '{}';
    case 'uuid':
      return '00000000-0000-4000-8000-000000000001';
    case 'bytea':
      return Buffer.from([0]);
    case 'inet':
    case 'cidr':
      return '127.0.0.1';
    default:
      return undefined; // tsvector, vector, …: leave to its default
  }
}

const cmd = process.argv[2];
const result =
  cmd === 'seed'
    ? await seed()
    : cmd === 'counts'
      ? await counts()
      : cmd === 'schema'
        ? await schema()
        : null;
await client.end();
if (!result) {
  console.error('usage: db-tools.mjs seed|counts|schema');
  process.exit(2);
}
console.log(JSON.stringify(result, null, 2));
