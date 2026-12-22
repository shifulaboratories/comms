// @ts-check
/**
 * A new team's first day, end to end, against the real built app:
 *
 *   create the admin account → one-click connect to BlueBubbles on "this Mac"
 *   → history imports → invite a teammate → they join with their own password
 *   → they sign in again → reply (reaches BlueBubbles) → a customer texts in
 *   (shows in the thread) → an agent connects over MCP with OAuth and reads it
 *   → Slack is connected and a customer is answered from there.
 *
 * Runs Comms the way Comms for Mac does (same environment variables), with a
 * stand-in BlueBubbles. Needs `pnpm build`, an EMPTY Postgres database and
 * Redis:
 *
 *   DATABASE_URL=postgres://… REDIS_URL=redis://… pnpm test:e2e
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { startFakeBlueBubbles } from './fake-bluebubbles.mjs';
import { startFakeSlack } from './fake-slack.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.E2E_PORT ?? 3210);
const BASE = `http://localhost:${PORT}`;
// What Comms for Mac passes as COMMS_LAN_URL: the address teammates use.
const LAN_URL = 'http://office-mac.local:3000';
const CUSTOMER = '+15557654321';
// Wait for the page's scripts: a click before React hydrates does nothing.
const HYDRATED = /** @type {const} */ ({ waitUntil: 'networkidle' });

const admin = { name: 'Jane Admin', email: 'jane@example.test', password: 'e2e-admin-pass-1' };
const mate = { name: 'Tom Teammate', email: 'tom@example.test', password: 'e2e-tom-pass-1' };

/** @type {Awaited<ReturnType<typeof startFakeBlueBubbles>>} */
let bb;
/** @type {Awaited<ReturnType<typeof startFakeSlack>>} */
let slack;
/** @type {import('node:child_process').ChildProcess | undefined} */
let comms;
let commsLog = '';
/** @type {import('playwright').Browser} */
let browser;
/** @type {import('playwright').BrowserContext} */
let adminCtx;
/** @type {import('playwright').BrowserContext} */
let mateCtx;
let joinPath = '';
/** The admin's OAuth access token, reused for the REST API. */
let adminBearer = '';

for (const v of ['DATABASE_URL', 'REDIS_URL']) {
  if (!process.env[v]) throw new Error(`${v} is required (an empty database).`);
}

/** @param {string} cmd @param {string[]} args @param {NodeJS.ProcessEnv} env */
function run(cmd, args, env) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { cwd: ROOT, env, stdio: 'inherit' });
    p.on('exit', (code) => (code === 0 ? resolve(undefined) : reject(new Error(`${cmd} ${code}`))));
  });
}

/** @template T @param {() => Promise<T | undefined | null | false>} fn @param {string} what */
async function waitFor(fn, what, timeoutMs = 30_000) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn().catch(() => undefined);
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 500));
  }
}

before(async () => {
  bb = await startFakeBlueBubbles();
  slack = await startFakeSlack({ email: admin.email });
  bb.seed(CUSTOMER, 'Hi, is my order ready?');

  // Comms for Mac writes this file once it finds BlueBubbles on the Mac.
  const dir = mkdtempSync(join(tmpdir(), 'comms-e2e-'));
  const bbFile = join(dir, 'bluebubbles.json');
  writeFileSync(bbFile, JSON.stringify({ serverUrl: bb.url, password: bb.password }));

  /** @type {NodeJS.ProcessEnv} */
  const env = {
    ...process.env,
    NODE_ENV: 'production',
    PORT: String(PORT),
    BIND_HOST: '127.0.0.1',
    COMMS_WORKER: 'embedded',
    COMMS_LOCAL_BLUEBUBBLES_FILE: bbFile,
    WEBHOOK_BASE_URL: BASE,
    STORAGE_DIR: join(dir, 'files'),
    COMMS_LAN_URL: LAN_URL,
    SLACK_API_URL: slack.url,
    NEXT_TELEMETRY_DISABLED: '1',
  };
  delete env.APP_URL;

  await run('node', ['packages/db/dist/migrate.js'], env);
  comms = spawn('pnpm', ['--filter', '@comms/web', 'start'], { cwd: ROOT, env, detached: true });
  comms.stdout?.on('data', (d) => (commsLog += d));
  comms.stderr?.on('data', (d) => (commsLog += d));
  await waitFor(
    async () => {
      const res = await fetch(`${BASE}/api/health`);
      return res.ok && (await res.json()).service === 'comms-web';
    },
    'Comms to start',
    90_000,
  );

  browser = await chromium.launch({
    executablePath: process.env.E2E_CHROMIUM || undefined,
  });
  adminCtx = await browser.newContext({ baseURL: BASE });
  mateCtx = await browser.newContext({ baseURL: BASE });
});

after(async (t) => {
  await browser?.close();
  if (comms?.pid) {
    try {
      process.kill(-comms.pid, 'SIGTERM'); // the whole group: pnpm, next, worker
    } catch {}
  }
  await bb?.close();
  await slack?.close();
  if (process.exitCode) console.log('--- Comms output ---\n' + commsLog.slice(-8000));
});

test('first run: create the admin account, lands on one-click connect', async () => {
  const page = await adminCtx.newPage();
  await page.goto('/', HYDRATED);
  await page.waitForURL('**/setup');
  const inputs = page.locator('form input');
  await inputs.nth(0).fill('Acme Support');
  await inputs.nth(1).fill(admin.name);
  await inputs.nth(2).fill(admin.email);
  await inputs.nth(3).fill(admin.password);
  await page.getByRole('button', { name: 'Create workspace' }).click();
  // With BlueBubbles on this Mac, setup goes straight to the one-click card.
  await page.waitForURL('**/settings/inboxes/setup');
  await page.getByText('BlueBubbles is ready on this Mac').waitFor();
  await page.close();
});

test('connect BlueBubbles in one click, history imports', async () => {
  const page = await adminCtx.newPage();
  await page.goto('/settings/inboxes/setup', HYDRATED);
  await page.getByRole('button', { name: 'Connect iMessage' }).click();
  // The done card's button; "You're live" alone also matches a step of the
  // hidden manual wizard below it.
  const done = page.getByRole('link', { name: 'Go to my inbox' });
  const toasts = page.locator('[data-sonner-toast]');
  await done.waitFor({ timeout: 15_000 }).catch(async () => {
    assert.fail(`no "You’re live" card; toasts: ${await toasts.allInnerTexts()}`);
  });
  // The success card must stay up, not give way to the manual wizard.
  await page.waitForTimeout(1500);
  assert.ok(await done.isVisible(), '"You’re live" card disappeared after connecting');
  assert.equal(bb.hooks.length, 1, 'Comms registered its webhook with BlueBubbles');
  assert.ok(bb.hooks[0].url.startsWith(`${BASE}/api/webhooks/bluebubbles/`));

  await waitFor(async () => {
    await page.goto('/inbox', HYDRATED);
    return (await page.locator('a[href^="/inbox/conv_"]').count()) > 0;
  }, 'the imported conversation in the inbox');
  await page.close();
});

test('invite a teammate: the link uses the team address, not localhost', async () => {
  const page = await adminCtx.newPage();
  await page.goto('/settings/team', HYDRATED);
  await page.getByRole('button', { name: 'Invite teammate' }).click();
  await page.locator('#i-email').fill(mate.email);
  await page.getByRole('button', { name: 'Create invite' }).click();
  const message = await page.locator('[role=dialog] textarea').inputValue();

  assert.match(message, /Comms-Desktop-Setup\.exe/);
  const link = /https?:\/\/\S+\/join\/\S+/.exec(message)?.[0];
  assert.ok(link, `invite message has a join link:\n${message}`);
  assert.ok(link.startsWith(`${LAN_URL}/join/`), `link uses COMMS_LAN_URL: ${link}`);
  joinPath = new URL(link).pathname;
  await page.close();
});

test('the teammate joins with their own password and lands in the inbox', async () => {
  const page = await mateCtx.newPage();
  await page.goto(joinPath, HYDRATED);
  await page.getByText('Join Acme Support').waitFor();
  const inputs = page.locator('form input:not([type=hidden])');
  assert.equal(await inputs.nth(0).inputValue(), mate.email);
  await inputs.nth(1).fill(mate.name);
  await inputs.nth(2).fill(mate.password);
  await page.getByRole('button', { name: /Join/ }).click();
  await page.waitForURL('**/inbox');
  await page.close();
});

test('invite links: used once, and a broken link says so', async () => {
  const page = await (await browser.newContext({ baseURL: BASE })).newPage();
  await page.goto(joinPath, HYDRATED);
  await page.getByText('You’re already set up').waitFor();
  await page.goto(`${joinPath.slice(0, -4)}`, HYDRATED); // pasted with the end cut off
  await page.getByText('This invite link doesn’t work').waitFor();
  await page.context().close();
});

test('the teammate signs in again with email and password', async () => {
  await mateCtx.clearCookies();
  const page = await mateCtx.newPage();
  await page.goto('/inbox', HYDRATED);
  await page.waitForURL('**/login**');
  await page.locator('input[type=email]').fill(mate.email);
  await page.locator('input[type=password]').fill(mate.password);
  await page.locator('button[type=submit]').first().click();
  await page.waitForURL('**/inbox');
  await page.close();
});

test('reply to a customer: it reaches BlueBubbles', async () => {
  const page = await mateCtx.newPage();
  await page.goto('/inbox', HYDRATED);
  await page.locator('a[href^="/inbox/conv_"]').first().click();
  await page.getByText('Hi, is my order ready?').waitFor();
  const box = page.locator('textarea').first();
  await box.fill('Yes, ready for pickup today!');
  await box.press('Enter');
  // Sends wait a few seconds so they can be undone.
  const sent = await waitFor(
    async () => bb.sent.find((s) => s.message === 'Yes, ready for pickup today!'),
    'the reply to reach BlueBubbles',
  );
  assert.equal(sent.chatGuid, `iMessage;-;${CUSTOMER}`);
  await page.close();
});

test('a customer texts in: it shows in the conversation', async () => {
  const page = await mateCtx.newPage();
  await page.goto('/inbox', HYDRATED);
  await page.locator('a[href^="/inbox/conv_"]').first().click();
  await page.getByText('Hi, is my order ready?').waitFor();
  assert.equal(await bb.inbound(CUSTOMER, 'Great, are you open Sunday?'), 1);
  await waitFor(async () => {
    if (await page.getByText('Great, are you open Sunday?').count()) return true;
    await page.reload();
    return false;
  }, 'the inbound message in the thread');
  await page.close();
});

test('an agent connects over MCP with OAuth and reads the inbox', async () => {
  const unauth = await fetch(`${BASE}/api/mcp`, { method: 'POST' });
  assert.equal(unauth.status, 401);
  assert.match(unauth.headers.get('www-authenticate') ?? '', /resource_metadata=/);

  const meta = await (await fetch(`${BASE}/.well-known/oauth-authorization-server`)).json();
  const redirectUri = 'http://127.0.0.1:9/callback';
  const reg = await fetch(meta.registration_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      client_name: 'E2E Agent',
      redirect_uris: [redirectUri],
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
    }),
  });
  assert.equal(reg.status, 201, await reg.clone().text());
  const { client_id } = await reg.json();

  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const authorize = new URL(meta.authorization_endpoint);
  for (const [k, v] of Object.entries({
    response_type: 'code',
    client_id,
    redirect_uri: redirectUri,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    scope: 'comms offline_access',
    state: 'e2e',
    resource: `${BASE}/api/mcp`,
  })) {
    authorize.searchParams.set(k, v);
  }

  const page = await adminCtx.newPage();
  /** @type {string | null} */
  let callback = null;
  await page.route(`${redirectUri}**`, (route) => {
    callback = route.request().url();
    return route.fulfill({ body: 'ok' });
  });
  await page.goto(authorize.toString(), HYDRATED);
  await page.getByText('Connect E2E Agent to Comms').waitFor();
  await page.getByRole('button', { name: 'Allow' }).click();
  await waitFor(async () => callback, 'the OAuth redirect');
  const cb = new URL(/** @type {string} */ (/** @type {unknown} */ (callback)));
  assert.equal(cb.searchParams.get('state'), 'e2e');
  await page.close();

  const tokenRes = await fetch(meta.token_endpoint, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code: cb.searchParams.get('code') ?? '',
      client_id,
      code_verifier: verifier,
      redirect_uri: redirectUri,
      resource: `${BASE}/api/mcp`,
    }),
  });
  assert.equal(tokenRes.status, 200, await tokenRes.clone().text());
  const { access_token, refresh_token } = await tokenRes.json();
  adminBearer = access_token;
  assert.ok(refresh_token);

  /** @param {string} method @param {unknown} [params] */
  const rpc = async (method, params) => {
    const res = await fetch(`${BASE}/api/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${access_token}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
    assert.equal(res.status, 200);
    return (await res.json()).result;
  };
  const init = await rpc('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'e2e', version: '1' },
  });
  assert.equal(init.serverInfo.name, 'comms');
  const tools = await rpc('tools/list');
  assert.ok(tools.tools.some((/** @type {any} */ t) => t.name === 'send_reply'));
  const list = await rpc('tools/call', { name: 'list_conversations', arguments: {} });
  assert.match(list.content[0].text, /Great, are you open Sunday\?/);
  mcpCall = async (name, args = {}) => {
    const r = await rpc('tools/call', { name, arguments: args });
    assert.ok(!r.isError, `${name}: ${r.content?.[0]?.text}`);
    return r.structuredContent;
  };
});

/** @type {(name: string, args?: Record<string, unknown>) => Promise<any>} */
let mcpCall = async () => {
  throw new Error('MCP is not connected');
};

test('an agent runs the inbox over MCP: find, read, tag, mark, report', async () => {
  // A person, found by their number typed the way people type it.
  const found = await mcpCall('find_contacts', { query: '(555) 765-4321' });
  assert.equal(found.contacts.length, 1);
  const conv = found.contacts[0].recentConversations[0];
  assert.ok(conv?.number, 'the contact links to their conversation');

  // The ticket number works where an id does.
  const ref = `#${conv.number}`;
  const read = await mcpCall('get_conversation', { conversationId: ref });
  assert.equal(read.conversation.id, conv.id);
  const page = await mcpCall('get_messages', { conversationId: ref, limit: 1 });
  assert.equal(page.messages.length, 1);

  const hits = await mcpCall('search_conversations', { query: 'Sunday', status: 'active' });
  assert.ok(hits.results.some((/** @type {any} */ r) => r.id === conv.id));

  // A new tag, created on the spot (the owner may), then matched case-insensitively.
  const tagged = await mcpCall('tag_conversation', {
    conversationId: ref,
    add: ['E2E Weekend'],
    createMissing: true,
  });
  assert.deepEqual(tagged.created, ['E2E Weekend']);
  const again = await mcpCall('tag_conversation', { conversationId: ref, add: ['e2e weekend'] });
  assert.deepEqual(again.tags, ['E2E Weekend']);

  await mcpCall('mark_conversation', { conversationId: ref, read: true, pinned: true });
  const drafts = await mcpCall('list_drafts');
  assert.ok(Array.isArray(drafts.mine) && Array.isArray(drafts.sharedForApproval));
  const scheduled = await mcpCall('list_scheduled');
  assert.ok(Array.isArray(scheduled.items));

  // Reports are optional: either numbers, or a clear reason they're off.
  const r = await mcpCall('get_report', { days: 7 }).catch((/** @type {Error} */ e) => e);
  if (r instanceof Error) assert.match(r.message, /switched off/);
  else assert.equal(typeof r.volume.inbound, 'number');
});

/** A tiny HTTP server that records what it receives and answers with `handler`. */
async function listen(handler) {
  /** @type {{ method: string, url: string, headers: import('node:http').IncomingHttpHeaders, body: string }[]} */
  const got = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', async () => {
      const r = { method: req.method ?? '', url: req.url ?? '', headers: req.headers, body };
      got.push(r);
      const [status, out] = await handler(r);
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(out === undefined ? '' : JSON.stringify(out));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', () => r(undefined)));
  const port = /** @type {import('node:net').AddressInfo} */ (server.address()).port;
  return { got, port, close: () => new Promise((r) => server.close(() => r(undefined))) };
}

/** @param {string} path @param {RequestInit} [init] */
const api = (path, init = {}) =>
  fetch(`${BASE}/api/v1${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${adminBearer}`,
      'content-type': 'application/json',
      ...(init.headers ?? {}),
    },
  });

test('an automation tool subscribes to events and gets signed deliveries (REST hooks)', async () => {
  assert.ok(adminBearer, 'the MCP test left an admin token');
  const receiver = await listen(async () => [200, { ok: true }]);
  try {
    const sub = await api('/hooks', {
      method: 'POST',
      body: JSON.stringify({
        url: `http://127.0.0.1:${receiver.port}/zap`,
        event: 'message.received',
        source: 'zapier',
      }),
    });
    assert.equal(sub.status, 201);
    const { id, secret } = await sub.json();
    assert.match(id, /^whk/);

    // Samples come from real data, for mapping fields.
    const sample = await (await api('/hooks/sample?event=message.received')).json();
    assert.ok(
      sample.some((/** @type {any} */ e) => e.data.message.text === 'Great, are you open Sunday?'),
    );

    // The "is anything listening" flag is cached for up to ten seconds per process.
    await new Promise((r) => setTimeout(r, 11_000));
    assert.equal(await bb.inbound(CUSTOMER, 'Do you ship to Canada?'), 1);
    const hit = await waitFor(
      async () =>
        receiver.got.find(
          (r) => JSON.parse(r.body || '{}').data?.message?.text === 'Do you ship to Canada?',
        ),
      'the event at the subscribed URL',
      45_000,
    );
    const event = JSON.parse(hit.body);
    assert.equal(event.type, 'message.received');
    assert.equal(event.data.conversation.contact.phones[0], CUSTOMER);
    const sig = String(hit.headers['comms-signature']);
    const [, t, v1] = /t=(\d+),v1=([0-9a-f]+)/.exec(sig) ?? [];
    assert.equal(v1, createHmac('sha256', secret).update(`${t}.${hit.body}`).digest('hex'));

    assert.equal((await api(`/hooks/${id}`, { method: 'DELETE' })).status, 204);
    assert.deepEqual((await (await api('/hooks')).json()).hooks, []);
  } finally {
    await receiver.close();
  }
});

test('an app adds buttons: composer text and a conversation note', async () => {
  /** @param {any} r */
  const handler = async (r) => {
    const manifest = {
      id: 'e2e-quotes',
      name: 'E2E Quotes',
      version: '1.0.0',
      description: 'Quotes for the e2e test.',
      category: 'other',
      capabilities: ['actions'],
      settings: [],
      actions: [
        {
          id: 'quote',
          label: 'Send a quote',
          placement: 'composer',
          inputs: [{ key: 'amount', label: 'Amount', type: 'number', required: true }],
        },
        { id: 'log', label: 'Log a call', placement: 'conversation' },
      ],
    };
    if (r.method === 'GET') return [200, manifest];
    assert.ok(r.headers['comms-signature'], 'Comms signs app requests');
    const body = JSON.parse(r.body);
    if (body.type === 'test') return [200, { ok: true }];
    if (body.type === 'action' && body.request.actionId === 'quote')
      return [
        200,
        { insertText: `Your quote is $${body.request.input.amount}.`, toast: 'Quote ready' },
      ];
    if (body.type === 'action' && body.request.actionId === 'log')
      return [200, { note: `Call logged for ${body.request.subject.phones[0]}` }];
    return [400, { error: 'unexpected' }];
  };
  const app = await listen(handler);
  try {
    const page = await adminCtx.newPage();
    await page.goto('/settings/admin?tab=apps', HYDRATED);
    const manifestUrl = page.getByPlaceholder('https://your-app.example.com/comms');
    await manifestUrl.fill(`http://localhost:${app.port}/comms`);
    await page
      .locator('form')
      .filter({ has: manifestUrl })
      .getByRole('button', { name: 'Install' })
      .click();
    await page.getByText('App installed. Copy its signing secret now').waitFor();

    await page.goto('/inbox', HYDRATED);
    await page.locator('a[href^="/inbox/conv_"]').first().click();
    await page.getByText('Do you ship to Canada?').waitFor();

    // Composer: the app's text lands in the reply box, nothing is sent.
    await page.getByRole('button', { name: 'Apps', exact: true }).click();
    await page.getByRole('button', { name: /Send a quote/ }).click();
    await page.getByLabel('Amount').fill('42');
    await page.getByRole('button', { name: 'Run' }).click();
    await waitFor(
      async () =>
        (await page.locator('textarea').first().inputValue()).includes('Your quote is $42.'),
      'the quote in the composer',
    );
    assert.ok(!bb.sent.some((s) => s.message.includes('Your quote is')), 'nothing was sent');

    // Sidebar: a conversation action adds an internal note.
    await page.getByRole('button', { name: /Log a call/ }).click();
    await page.getByRole('button', { name: 'Run' }).click();
    await page
      .getByText(`E2E Quotes · Log a call\nCall logged for ${CUSTOMER}`, { exact: true })
      .waitFor({ timeout: 15_000 });
    await page.close();
  } finally {
    await app.close();
  }
});

test('Slack: install the app, answer a customer and close from the channel', async () => {
  const page = await adminCtx.newPage();
  await page.goto('/settings/admin?tab=apps', HYDRATED);
  const dialog = page.getByRole('dialog');
  const open = () => page.getByRole('button', { name: /^Slack/ }).click();
  await open();
  const create = await dialog.getByRole('link', { name: 'Create Slack app' }).getAttribute('href');
  const manifest = JSON.parse(new URL(create ?? '').searchParams.get('manifest_json') ?? '');
  assert.equal(manifest.settings.socket_mode_enabled, true);
  await dialog.getByLabel('Bot token').fill('xoxb-e2e');
  await dialog.getByLabel('App-level token').fill('xapp-e2e');
  await dialog.getByLabel('Channel').fill('#customers');
  await dialog.getByRole('button', { name: 'Install' }).click();
  await dialog.waitFor({ state: 'hidden' });
  await open();
  await dialog.getByRole('button', { name: 'Test connection' }).click();
  await page.getByText('Connected to Acme, posting in #customers.').waitFor();
  await waitFor(async () => slack.connected, 'the Socket Mode connection');
  // The event bus notices a newly installed app within ten seconds.
  await page.waitForTimeout(10_000);

  const posts = () => slack.calls.filter((c) => c.method === 'chat.postMessage');
  await bb.inbound(CUSTOMER, 'Do you gift wrap?');
  const root = await waitFor(
    async () => posts().find((c) => c.body.blocks?.includes('Do you gift wrap?')),
    'the conversation in Slack',
  );
  assert.equal(root.body.channel, 'C0E2ECHAN');
  const thread_ts = root.ts;

  await slack.push('events_api', {
    type: 'event_callback',
    event: {
      type: 'message',
      channel: 'C0E2ECHAN',
      user: 'U1',
      text: 'We do, for free',
      ts: '1800000000.000001',
      thread_ts,
    },
  });
  await waitFor(
    async () => bb.sent.find((s) => s.message === 'We do, for free'),
    'the Slack reply to reach BlueBubbles',
  );
  await waitFor(
    async () =>
      slack.calls.find(
        (c) => c.method === 'reactions.add' && c.body.timestamp === '1800000000.000001',
      ),
    'the tick on the Slack reply',
  );

  await slack.push('interactive', {
    type: 'block_actions',
    user: { id: 'U1' },
    container: { channel_id: 'C0E2ECHAN', message_ts: thread_ts },
    actions: [{ action_id: 'comms_close', action_ts: '1' }],
  });
  await waitFor(
    async () =>
      slack.calls.find((c) => c.method === 'chat.update' && c.body.blocks.includes('Closed')),
    'the closed card in Slack',
  );
  await page.reload(HYDRATED);
  await open();
  await dialog.getByLabel('Comms teammate for jane').waitFor();
  if (process.env.E2E_SHOTS) {
    await page.screenshot({ path: `${process.env.E2E_SHOTS}/slack.png` });
  }
  await page.close();
});
