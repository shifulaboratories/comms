import { beforeEach, afterAll, expect, it, vi } from 'vitest';
import { closeDb, connectConnections, getDb, users, roles, eq } from '@comms/db';
import { getRedis } from '@comms/core';
import { saveOwnApp, startSignIn } from '@comms/plugins';
import { resetDatabase } from '../../../../packages/db/test/support/reset.js';
import { GET } from '../../src/app/api/connect/callback/route';
import { POST as postHl } from '../../src/app/api/connect/hl/route';
import { POST as postHubSpot } from '../../src/app/api/connect/hubspot/[key]/route';

/** Coming back from GoHighLevel, with a real database and a stubbed vendor. */
let session: string | null = null;
vi.mock('@/auth', () => ({ auth: async () => (session ? { user: { id: session } } : null) }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined }),
}));

const db = getDb();
beforeEach(async () => {
  await resetDatabase(db);
  await getRedis().flushdb();
  vi.stubGlobal('fetch', async (url: string | URL) =>
    Response.json(
      String(url).includes('/oauth/token')
        ? { access_token: 'a', refresh_token: 'r', expires_in: 86400, locationId: 'loc1' }
        : {},
    ),
  );
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await closeDb();
  getRedis().disconnect();
});

async function person(role: 'Admin' | 'Agent') {
  const r = await db.query.roles.findFirst({ where: eq(roles.name, role) });
  const [u] = await db
    .insert(users)
    .values({ email: `${Math.random()}@example.com`, roleId: r!.id })
    .returning();
  return u!.id;
}

it('finishes only for the admin who started, and lands back in Settings', async () => {
  const me = await person('Admin');
  await saveOwnApp('gohighlevel', { clientId: 'app1-x', clientSecret: 'shh' });
  const state = new URL(
    await startSignIn('gohighlevel', 'https://comms.test', me),
  ).searchParams.get('state');
  const back = async (as: string | null) => {
    session = as;
    const res = await GET(
      new Request(`https://comms.test/api/connect/callback?code=c&state=${state}`, {
        headers: { host: 'comms.test' },
      }),
    );
    expect(res.status).toBe(303);
    return new URL(res.headers.get('location')!);
  };
  for (const other of [null, await person('Agent'), await person('Admin')])
    expect((await back(other)).searchParams.get('connect')).toBe('failed');
  expect(await db.select().from(connectConnections)).toHaveLength(0);
  const done = await back(me);
  expect(done.pathname + done.search).toBe('/settings/admin?tab=apps&connect=ok');
  expect(await db.select().from(connectConnections)).toHaveLength(1);
});

it('refuses webhooks that are not from the vendor', async () => {
  const post = { method: 'POST', body: '{"locationId":"loc1"}' };
  expect((await postHl(new Request('https://comms.test/api/connect/hl', post))).status).toBe(401);
  const res = await postHubSpot(new Request('https://comms.test/api/connect/hubspot/x', post), {
    params: Promise.resolve({ key: 'x' }),
  });
  expect(res.status).toBe(401);
});
