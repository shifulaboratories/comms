import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgStore } from '../../src/pg-store';
import { runRelayFlow, setup } from '../support';

describe('relay on Postgres', () => {
  let store: PgStore;
  beforeAll(async () => {
    store = await PgStore.connect(process.env.DATABASE_URL!);
    await store.close();
    store = await PgStore.connect(process.env.DATABASE_URL!); // creating the tables twice is fine
  });
  afterAll(() => store.close());

  it('runs the whole flow', async () => {
    await runRelayFlow(setup({}, store));
  });

  it('reports the previous owner, caps the queue and expires events', async () => {
    for (const id of ['ins_a', 'ins_b'])
      await store.createInstance({ id, tokenHash: 'x', publicKey: 'y' });
    expect(await store.putAccount('hubspot', '1', 'ins_a')).toBeNull();
    expect(await store.putAccount('hubspot', '1', 'ins_b')).toBe('ins_a');
    const at = Date.now();
    expect(await store.pushEvent('ins_a', { id: 'e1', sealed: 's' }, at + 1000, 2)).toBe(true);
    expect(await store.pushEvent('ins_a', { id: 'e2', sealed: 's' }, at + 9000, 2)).toBe(true);
    expect(await store.pushEvent('ins_a', { id: 'e3', sealed: 's' }, at + 9000, 2)).toBe(false);
    expect((await store.listEvents('ins_a', 10, at + 2000)).map((e) => e.id)).toEqual(['e2']);
    await store.prune(at + 2000);
    expect((await store.listEvents('ins_a', 10, 0)).map((e) => e.id)).toEqual(['e2']);
    for (const id of ['ins_a', 'ins_b']) await store.deleteInstance(id);
    expect(await store.getAccount('hubspot', '1')).toBeNull();
  });
});
