import pg from 'pg';
import type { RelayProvider, SealedEvent } from '@comms/connect';
import type { Instance, OAuthSession, Store } from './store.js';

/**
 * The relay's own small schema, separate from Comms' migrations: a relay is a
 * different service, usually with its own database.
 */
const SCHEMA = `
create table if not exists relay_instances (
  id text primary key,
  token_hash text not null,
  public_key text not null,
  created_at timestamptz not null default now()
);
create table if not exists relay_sessions (
  id text primary key,
  instance_id text not null references relay_instances(id) on delete cascade,
  provider text not null,
  return_url text not null,
  browser_hash text,
  expires_at timestamptz not null
);
create table if not exists relay_accounts (
  provider text not null,
  account_id text not null,
  instance_id text not null references relay_instances(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (provider, account_id)
);
create table if not exists relay_hooks (
  id text primary key,
  instance_id text not null references relay_instances(id) on delete cascade,
  created_at timestamptz not null default now()
);
create table if not exists relay_events (
  seq bigint generated always as identity primary key,
  id text not null unique,
  instance_id text not null references relay_instances(id) on delete cascade,
  sealed text not null,
  expires_at timestamptz not null
);
create index if not exists relay_events_instance_idx on relay_events (instance_id, seq);
create index if not exists relay_accounts_instance_idx on relay_accounts (instance_id);
create index if not exists relay_hooks_instance_idx on relay_hooks (instance_id);
`;

export class PgStore implements Store {
  constructor(private readonly pool: pg.Pool) {}

  static async connect(connectionString: string): Promise<PgStore> {
    const pool = new pg.Pool({ connectionString, max: 10 });
    // Two replicas booting together must not race to create the tables.
    const client = await pool.connect();
    try {
      await client.query('begin');
      await client.query(`select pg_advisory_xact_lock(hashtext('comms-relay-schema'))`);
      await client.query(SCHEMA);
      await client.query('commit');
    } catch (err) {
      await client.query('rollback').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
    return new PgStore(pool);
  }

  close() {
    return this.pool.end();
  }

  private async rows<T>(sql: string, args: unknown[] = []): Promise<T[]> {
    return (await this.pool.query(sql, args)).rows as T[];
  }

  async createInstance(i: Instance) {
    await this.rows('insert into relay_instances (id, token_hash, public_key) values ($1,$2,$3)', [
      i.id,
      i.tokenHash,
      i.publicKey,
    ]);
  }
  async getInstance(id: string) {
    const [r] = await this.rows<Instance>(
      `select id, token_hash as "tokenHash", public_key as "publicKey" from relay_instances where id = $1`,
      [id],
    );
    return r ?? null;
  }
  async deleteInstance(id: string) {
    await this.rows('delete from relay_instances where id = $1', [id]);
  }

  private session(r: (Omit<OAuthSession, 'expiresAt'> & { expiresAt: Date }) | undefined) {
    return r ? { ...r, expiresAt: r.expiresAt.getTime() } : null;
  }
  private static SESSION = `id, instance_id as "instanceId", provider, return_url as "returnUrl", browser_hash as "browserHash", expires_at as "expiresAt"`;
  async putSession(s: OAuthSession) {
    await this.rows(
      `insert into relay_sessions (id, instance_id, provider, return_url, browser_hash, expires_at)
       values ($1,$2,$3,$4,$5,$6) on conflict (id) do update set browser_hash = excluded.browser_hash`,
      [s.id, s.instanceId, s.provider, s.returnUrl, s.browserHash, new Date(s.expiresAt)],
    );
  }
  async getSession(id: string) {
    const [r] = await this.rows<never>(
      `select ${PgStore.SESSION} from relay_sessions where id = $1`,
      [id],
    );
    return this.session(r);
  }
  async takeSession(id: string) {
    const [r] = await this.rows<never>(
      `delete from relay_sessions where id = $1 returning ${PgStore.SESSION}`,
      [id],
    );
    return this.session(r);
  }

  async putAccount(p: RelayProvider, accountId: string, instanceId: string) {
    // `prev` reads the snapshot from before the upsert.
    const [r] = await this.rows<{ prev: string | null }>(
      `with old as (select instance_id from relay_accounts where provider = $1 and account_id = $2),
       up as (insert into relay_accounts (provider, account_id, instance_id) values ($1,$2,$3)
              on conflict (provider, account_id) do update set instance_id = excluded.instance_id
              returning 1)
       select (select instance_id from old) as prev from up`,
      [p, accountId, instanceId],
    );
    return r?.prev ?? null;
  }
  async getAccount(p: RelayProvider, accountId: string) {
    const [r] = await this.rows<{ instance_id: string }>(
      'select instance_id from relay_accounts where provider = $1 and account_id = $2',
      [p, accountId],
    );
    return r?.instance_id ?? null;
  }
  async deleteAccount(p: RelayProvider, accountId: string, instanceId: string) {
    await this.rows(
      'delete from relay_accounts where provider = $1 and account_id = $2 and instance_id = $3',
      [p, accountId, instanceId],
    );
  }

  async putHook(id: string, instanceId: string) {
    await this.rows('insert into relay_hooks (id, instance_id) values ($1,$2)', [id, instanceId]);
  }
  async getHook(id: string) {
    const [r] = await this.rows<{ instance_id: string }>(
      'select instance_id from relay_hooks where id = $1',
      [id],
    );
    return r?.instance_id ?? null;
  }
  async countHooks(instanceId: string) {
    const [r] = await this.rows<{ n: number }>(
      'select count(*)::int as n from relay_hooks where instance_id = $1',
      [instanceId],
    );
    return r?.n ?? 0;
  }
  async deleteHook(id: string, instanceId: string) {
    await this.rows('delete from relay_hooks where id = $1 and instance_id = $2', [id, instanceId]);
  }

  async pushEvent(instanceId: string, e: SealedEvent, expiresAt: number, max: number) {
    const rows = await this.rows(
      `insert into relay_events (id, instance_id, sealed, expires_at)
       select $1, $2, $3, $4
       where (select count(*) from relay_events where instance_id = $2) < $5
       returning id`,
      [e.id, instanceId, e.sealed, new Date(expiresAt), max],
    );
    return rows.length > 0;
  }
  async listEvents(instanceId: string, limit: number, now: number) {
    return this.rows<SealedEvent>(
      `select id, sealed from relay_events where instance_id = $1 and expires_at > $2 order by seq limit $3`,
      [instanceId, new Date(now), limit],
    );
  }
  async ackEvents(instanceId: string, ids: string[]) {
    if (ids.length)
      await this.rows('delete from relay_events where instance_id = $1 and id = any($2::text[])', [
        instanceId,
        ids,
      ]);
  }
  async prune(now: number) {
    await this.rows('delete from relay_events where expires_at <= $1', [new Date(now)]);
    await this.rows('delete from relay_sessions where expires_at <= $1', [new Date(now)]);
  }
}
