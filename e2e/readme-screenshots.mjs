// @ts-check
/**
 * Retakes the screenshots and the GIF in the README (docs/assets/readme).
 *
 * Boots the real built app the way Comms for Mac runs it, with the stand-in
 * BlueBubbles from the end-to-end test, fills it with a small demo shop
 * ("Fern & Co."), then photographs it in a browser. Needs `pnpm build`, an
 * EMPTY Postgres database, Redis, and ffmpeg on the PATH (for the GIF and to
 * shrink the PNGs):
 *
 *   DATABASE_URL=postgres://… REDIS_URL=redis://… pnpm --filter @comms/e2e screenshots
 *
 * Images reused from elsewhere (the app icon, the one-click connect card, the
 * Comms Desktop connect screen, the MCP consent screen) are not retaken here.
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { startFakeBlueBubbles } from './fake-bluebubbles.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'docs/assets/readme');
const PORT = Number(process.env.E2E_PORT ?? 3210);
const BASE = `http://localhost:${PORT}`;
const HYDRATED = /** @type {const} */ ({ waitUntil: 'networkidle' });
const VIEWPORT = { width: 1600, height: 1000 };
const PASSWORD = 'demo-pass-123';
const admin = { name: 'Dana Reyes', email: 'dana@fernandco.test' };
const teammates = [
  { name: 'Tom Becker', email: 'tom@fernandco.test' },
  { name: 'Ava Morales', email: 'ava@fernandco.test' },
];

for (const v of ['DATABASE_URL', 'REDIS_URL']) {
  if (!process.env[v]) throw new Error(`${v} is required (an empty database).`);
}
const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
if (!hasFfmpeg) console.warn('ffmpeg not found: PNGs are saved unshrunk and the GIF is skipped.');

// ---- Demo customers: [number, first, last, [minutes ago, text, sent by us?][]] ----
/** @type {[string, string, string, [number, string, boolean?][]][]} */
const customers = [
  ['+15551230001', 'Maya', 'Chen', [[95, 'Hi! Is my order #4821 ready for pickup?']]],
  [
    '+15551230002',
    'Luis',
    'Ortega',
    [
      [240, 'The ceramic lamp arrived today but the shade is cracked 😕'],
      [
        232,
        'So sorry about that Luis! Could you send a photo? We’ll get a new shade out right away.',
        true,
      ],
      [12, 'Here you go. It’s the one on the left'],
    ],
  ],
  [
    '+15551230003',
    'Priya',
    'Natarajan',
    [
      [400, 'Can I move my delivery to Saturday morning instead?'],
      [395, 'Of course! Saturday 9–11am works. You’re all set.', true],
      [30, 'Perfect, thank you 🙏'],
    ],
  ],
  [
    '+15551230004',
    'Jordan',
    'Park',
    [
      [55, 'Do you still have the oak side table in stock?'],
      [54, 'Also is there a matching shelf?'],
    ],
  ],
  [
    '+15551230005',
    'Emma',
    'Wilson',
    [[600, 'The rug looks amazing in our living room. Thanks so much!']],
  ],
  ['+15551230006', 'Sam', 'Okafor', [[8, 'What time do you close today?']]],
  ['+15551230007', 'Grace', 'Liu', [[180, 'Is there a warranty on the linen sofa?']]],
  [
    '+15551230008',
    'Noah',
    'Bennett',
    [
      [900, 'Hey, can I return a throw pillow without the receipt?'],
      [890, 'Yes! Bring it by with the card you paid with and we’ll look it up.', true],
    ],
  ],
];
const macros = [
  [
    'Order ready',
    'ready',
    'Good news, {{contact.first_name}}! Your order is ready for pickup at 214 Fern St. We’re open until 6pm today.',
  ],
  ['Store hours', 'hours', 'We’re open 10am–6pm Monday to Saturday, and 11am–4pm on Sunday.'],
  [
    'Replacement on the way',
    'replace',
    'Thanks for the photo! A replacement is on its way and should arrive in 2–3 days. No need to send the old one back.',
  ],
  [
    'Warranty',
    'warranty',
    'All our furniture comes with a 2-year warranty covering frames, joints and upholstery seams.',
  ],
];
// Tag name → index of its colour swatch on Settings → Tags.
const tags = { Damaged: 0, Delivery: 1, Question: 2, Order: 3, VIP: 4 };
/** @type {Record<string, { tags: string[], assignee?: string, priority?: string, note?: string }>} */
const tickets = {
  'Luis Ortega': {
    tags: ['Damaged'],
    assignee: 'Tom Becker',
    priority: 'high',
    note: '@Tom can you ship a replacement shade today? It’s from order #4790.',
  },
  'Maya Chen': { tags: ['Order'], assignee: admin.name },
  'Priya Natarajan': { tags: ['Delivery'], assignee: 'Ava Morales' },
  'Jordan Park': { tags: ['Question'], assignee: 'Ava Morales' },
  'Grace Liu': { tags: ['Question', 'VIP'] },
  'Emma Wilson': { tags: ['VIP'] },
};

// ---- Boot ----
const bb = await startFakeBlueBubbles();
const now = Date.now();
for (const [addr, first, last, msgs] of customers) {
  bb.contact(addr, first, last);
  for (const [ago, text, fromMe] of msgs) bb.seed(addr, text, { at: now - ago * 60_000, fromMe });
}
const dir = mkdtempSync(join(tmpdir(), 'comms-shots-'));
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
  COMMS_LAN_URL: 'http://office-mac.local:3000',
  NEXT_TELEMETRY_DISABLED: '1',
};
delete env.APP_URL;
if (
  spawnSync('node', ['packages/db/dist/migrate.js'], { cwd: ROOT, env, stdio: 'inherit' }).status
) {
  throw new Error('migrations failed');
}
const comms = spawn('pnpm', ['--filter', '@comms/web', 'start'], {
  cwd: ROOT,
  env,
  detached: true,
});
let log = '';
comms.stdout?.on('data', (d) => (log += d));
comms.stderr?.on('data', (d) => (log += d));
for (let i = 0; ; i++) {
  const ok = await fetch(`${BASE}/api/health`).then(
    (r) => r.ok,
    () => false,
  );
  if (ok) break;
  if (i > 180) throw new Error('Comms did not start:\n' + log.slice(-4000));
  await new Promise((r) => setTimeout(r, 500));
}

const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM || undefined });
try {
  // ---- Fill the demo workspace ----
  const adminCtx = await browser.newContext({ baseURL: BASE, viewport: VIEWPORT });
  const p = await adminCtx.newPage();
  await p.goto('/', HYDRATED);
  await p.waitForURL('**/setup');
  const setup = p.locator('form input');
  await setup.nth(0).fill('Fern & Co.');
  await setup.nth(1).fill(admin.name);
  await setup.nth(2).fill(admin.email);
  await setup.nth(3).fill(PASSWORD);
  await p.getByRole('button', { name: 'Create workspace' }).click();
  await p.waitForURL('**/settings/inboxes/setup');
  await p.goto('/settings/inboxes/setup', HYDRATED);
  await p.getByRole('button', { name: 'Connect iMessage' }).click();
  await p.getByRole('link', { name: 'Go to my inbox' }).waitFor({ timeout: 20_000 });

  for (const mate of teammates) {
    await p.goto('/settings/team', HYDRATED);
    await p.getByRole('button', { name: 'Invite teammate' }).click();
    await p.locator('#i-email').fill(mate.email);
    await p.getByRole('button', { name: 'Create invite' }).click();
    const message = await p.locator('[role=dialog] textarea').inputValue();
    const link = /https?:\/\/\S+\/join\/\S+/.exec(message)?.[0];
    if (!link) throw new Error('no join link in the invite');
    const ctx = await browser.newContext({ baseURL: BASE });
    const q = await ctx.newPage();
    await q.goto(new URL(link).pathname, HYDRATED);
    const inputs = q.locator('form input:not([type=hidden])');
    await inputs.nth(1).fill(mate.name);
    await inputs.nth(2).fill(PASSWORD);
    await q.getByRole('button', { name: /Join/ }).click();
    await q.waitForURL('**/inbox');
    await ctx.close();
  }

  await p.goto('/settings/macros', HYDRATED);
  for (const [name, shortcut, text] of macros) {
    await p.getByPlaceholder('Greeting').fill(name);
    await p.getByPlaceholder('/hi').fill(shortcut);
    await p.locator('textarea').first().fill(text);
    await p.getByRole('button', { name: 'Add macro' }).click();
    await p.getByText(name).first().waitFor();
  }

  await p.goto('/settings/tags', HYDRATED);
  const tagForm = p.locator('form').first();
  for (const [name, swatch] of Object.entries(tags)) {
    await p.getByPlaceholder('e.g. Billing').fill(name);
    await tagForm.locator('button').nth(swatch).click();
    await tagForm.locator('button[type=submit]').click();
    await p.getByText(name).first().waitFor();
  }

  // Tickets are set over MCP with a personal token: steadier than the UI.
  await p.goto('/settings/api', HYDRATED);
  await p.getByText('Advanced: personal access tokens').click();
  await p.locator('#token-name').fill('README screenshots');
  await p.getByRole('button', { name: 'Create token' }).click();
  const token = /comms_pat_[A-Za-z0-9_-]{43}/.exec(
    await p.locator('code').filter({ hasText: 'comms_pat_' }).first().innerText(),
  )?.[0];
  if (!token) throw new Error('no token shown');
  let rpc = 1;
  /** @param {string} name @param {Record<string, unknown>} args */
  const mcp = async (name, args = {}) => {
    const res = await fetch(`${BASE}/api/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: rpc++,
        method: 'tools/call',
        params: { name, arguments: args },
      }),
    });
    const body = await res.json();
    if (body.error || body.result?.isError) throw new Error(`${name}: ${JSON.stringify(body)}`);
    return JSON.parse(body.result.content[0].text);
  };
  // History import and the address-book names land in the background.
  /** @type {any[]} */
  let conversations = [];
  for (let i = 0; ; i++) {
    ({ conversations } = await mcp('list_conversations'));
    const titles = new Set(conversations.map((c) => c.title));
    if (Object.keys(tickets).every((t) => titles.has(t))) break;
    if (i > 60) throw new Error(`conversations never got their names: ${[...titles]}`);
    await new Promise((r) => setTimeout(r, 1000));
  }
  for (const [title, t] of Object.entries(tickets)) {
    const c = conversations.find((/** @type {any} */ x) => x.title === title);
    if (!c) throw new Error(`no conversation for ${title}`);
    await mcp('tag_conversation', { conversationId: c.id, add: t.tags });
    if (t.assignee || t.priority) {
      await mcp('update_conversation', {
        conversationId: c.id,
        ...(t.assignee ? { assignee: t.assignee } : {}),
        ...(t.priority ? { priority: t.priority } : {}),
      });
    }
    if (t.note) await mcp('add_internal_note', { conversationId: c.id, body: t.note });
  }
  const state = await adminCtx.storageState();
  await adminCtx.close();

  // ---- Photograph it ----
  /** @param {'light' | 'dark'} colorScheme @param {object} [extra] */
  const open = async (colorScheme = 'light', extra = {}) => {
    const ctx = await browser.newContext({
      baseURL: BASE,
      viewport: VIEWPORT,
      storageState: state,
      colorScheme,
      ...extra,
    });
    return { ctx, page: await ctx.newPage() };
  };
  /** @param {import('playwright').Page} page @param {string} who */
  const openConversation = async (page, who) => {
    await page.goto('/inbox', HYDRATED);
    await page.locator('a[href^="/inbox/conv_"]', { hasText: who }).first().click();
    await page.waitForLoadState('networkidle');
    await page.getByText('Ticket', { exact: true }).waitFor();
    if (!(await page.getByText('Assignee', { exact: true }).isVisible())) {
      await page.getByText('Ticket', { exact: true }).click();
    }
    await page.mouse.move(0, VIEWPORT.height - 1);
    await page.waitForTimeout(800);
  };
  const shots = mkdtempSync(join(tmpdir(), 'comms-shots-png-'));

  for (const scheme of /** @type {const} */ (['light', 'dark'])) {
    const { ctx, page } = await open(scheme);
    await openConversation(page, 'Luis Ortega');
    await page.screenshot({ path: join(shots, `inbox-${scheme}.png`) });
    await ctx.close();
  }

  {
    const { ctx, page } = await open();
    await openConversation(page, 'Maya Chen');
    await page.getByPlaceholder(/Type a message/).click();
    await page.keyboard.type('/');
    await page.getByText('Store hours').waitFor();
    await page.screenshot({
      path: join(shots, 'macros.png'),
      clip: { x: 628, y: 590, width: 684, height: 410 },
    });
    await page.keyboard.press('Escape');
    await page.keyboard.press('Backspace');
    await page.locator('body').click({ position: { x: 900, y: 400 } });
    await page.keyboard.press('Control+k');
    await page.getByPlaceholder(/Search, or act/).waitFor();
    await page.getByPlaceholder(/Search, or act/).fill('assign');
    await page.waitForTimeout(600);
    await page.screenshot({
      path: join(shots, 'command-menu.png'),
      clip: { x: 524, y: 160, width: 552, height: 450 },
    });
    await ctx.close();
  }

  {
    const { ctx, page } = await open();
    await page.goto('/settings/api', HYDRATED);
    await page.screenshot({
      path: join(shots, 'mcp-settings.png'),
      clip: { x: 660, y: 100, width: 760, height: 560 },
    });
    await ctx.close();
  }

  // The GIF: a customer texts in live, the agent answers with the /hours macro.
  if (hasFfmpeg) {
    const videoDir = mkdtempSync(join(tmpdir(), 'comms-shots-video-'));
    // A short window keeps the GIF compact: the thread on top, the composer below.
    const size = { width: VIEWPORT.width, height: 640 };
    const { ctx, page } = await open('light', {
      viewport: size,
      recordVideo: { dir: videoDir, size },
    });
    await openConversation(page, 'Sam Okafor');
    await page.waitForTimeout(1500);
    await bb.inbound('+15551230006', 'And are you open on Sunday too?');
    await page.waitForTimeout(2500);
    await page.getByPlaceholder(/Type a message/).click();
    await page.keyboard.type('/hours', { delay: 140 });
    await page.waitForTimeout(900);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(1300);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(8000);
    await ctx.close();
    const video = join(videoDir, readdirSync(videoDir)[0] ?? '');
    const gif = spawnSync(
      'ffmpeg',
      [
        '-v',
        'error',
        '-y',
        '-ss',
        '1.5',
        '-t',
        '14',
        '-i',
        video,
        '-vf',
        'crop=684:640:628:0,fps=8,split[a][b];[a]palettegen=max_colors=64:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle',
        join(OUT, 'reply.gif'),
      ],
      { stdio: 'inherit' },
    );
    if (gif.status) throw new Error('ffmpeg could not make the GIF');
    rmSync(videoDir, { recursive: true, force: true });
  }

  // Shrink to a 256-colour palette: UI screenshots lose nothing visible.
  for (const name of readdirSync(shots)) {
    const target = join(OUT, name);
    const shrunk =
      hasFfmpeg &&
      spawnSync('ffmpeg', [
        '-v',
        'error',
        '-y',
        '-i',
        join(shots, name),
        '-vf',
        'split[a][b];[a]palettegen=max_colors=256[p];[b][p]paletteuse=dither=none',
        target,
      ]).status === 0;
    if (!shrunk) renameSync(join(shots, name), target);
  }
  rmSync(shots, { recursive: true, force: true });
  console.log(`Saved to ${OUT}`);
} finally {
  await browser.close();
  if (comms.pid) {
    try {
      process.kill(-comms.pid, 'SIGTERM');
    } catch {}
  }
  await bb.close();
}
