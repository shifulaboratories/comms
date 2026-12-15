// @ts-check
/**
 * Launches a built Comms Desktop (Tauri) against a stand-in Comms server and
 * walks the first run: the connect screen connects by itself (COMMS_SERVER),
 * the inbox loads, the page finds the desktop bridge and the app accepts its
 * calls; then a restart with the server away shows the offline screen and
 * goes back to the inbox by itself when the server returns.
 *
 * The page reports what it saw to the stand-in server, so no WebDriver is
 * needed.
 *
 *   npm run build -- --no-bundle      (or: cargo build)
 *   xvfb-run -a node test/smoke.js src-tauri/target/release/comms-desktop
 */
'use strict';

const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');

const PAGE = `<!doctype html><title>Comms</title><p>inbox</p><script>
(async () => {
  const r = { path: location.pathname, bridge: typeof window.commsDesktop,
    permission: window.Notification && Notification.permission, node: typeof require };
  try { await window.__TAURI_INTERNALS__.invoke('set_badge', { count: 3 }); r.badge = 'ok'; }
  catch (e) { r.badge = String(e); }
  try { await window.__TAURI_INTERNALS__.invoke('notify', { title: 'Ana', body: 'hi' }); r.notify = 'ok'; }
  catch (e) { r.notify = String(e); }
  // Not for this page: the connect screen's commands are refused here.
  try { await window.__TAURI_INTERNALS__.invoke('connect_state'); r.connectState = 'allowed'; }
  catch (e) { r.connectState = 'refused'; }
  navigator.sendBeacon('/report', JSON.stringify(r));
  fetch('/report', { method: 'POST', body: JSON.stringify(r) }).catch(() => {});
})();
</script>`;

(async () => {
  const bin = process.argv[2];
  if (!bin) throw new Error('usage: node test/smoke.js <path to built app>');

  /** @type {((r: any) => void)[]} */
  let waiting = [];
  const server = http.createServer((req, res) => {
    if (req.url === '/api/health') {
      res.setHeader('content-type', 'application/json');
      return res.end(JSON.stringify({ status: 'ok', service: 'comms-web' }));
    }
    if (req.url === '/report' && req.method === 'POST') {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        res.end('ok');
        const r = JSON.parse(body);
        const w = waiting;
        waiting = [];
        w.forEach((f) => f(r));
      });
      return;
    }
    res.setHeader('content-type', 'text/html');
    res.end(PAGE);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', () => r(null)));
  const port = /** @type {import('node:net').AddressInfo} */ (server.address()).port;
  const origin = `http://127.0.0.1:${port}`;

  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'comms-tauri-'));
  const env = {
    ...process.env,
    HOME: home,
    XDG_CONFIG_HOME: path.join(home, '.config'),
    XDG_DATA_HOME: path.join(home, '.local/share'),
    COMMS_SERVER: `127.0.0.1:${port}`,
  };

  /** @param {number} ms */
  const report = (ms) =>
    new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('the page never reported back')), ms);
      waiting.push((r) => (clearTimeout(t), resolve(r)));
    });

  const launch = () => {
    const child = spawn(bin, [], { env, stdio: ['ignore', 'inherit', 'inherit'] });
    child.on('exit', (code, sig) => {
      if (code && !stopping) console.error(`app exited early: ${code ?? sig}`);
    });
    return child;
  };
  let stopping = false;

  let app = launch();
  try {
    const first = /** @type {any} */ (await report(45_000));
    console.log('first run:', first);
    assert.equal(first.path, '/inbox');
    assert.equal(first.bridge, 'object');
    assert.equal(first.node, 'undefined');
    assert.equal(first.permission, 'granted');
    assert.equal(first.badge, 'ok');
    assert.equal(first.notify, 'ok');
    assert.equal(first.connectState, 'refused');

    const settingsFile = path.join(
      env.XDG_CONFIG_HOME,
      'com.shifulaboratories.comms.desktop.tauri',
      'settings.json',
    );
    const saved = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
    assert.equal(saved.serverUrl, origin);

    // Second launch, with the server away: the offline screen, then straight
    // back to the inbox once the server answers again (no connect screen).
    stopping = true;
    app.kill('SIGTERM');
    await new Promise((r) => app.once('exit', r));
    stopping = false;
    delete env.COMMS_SERVER;
    server.close();
    server.closeAllConnections();
    app = launch();
    await new Promise((r) => setTimeout(r, 6000));
    const second = report(40_000);
    await new Promise((r) => server.listen(port, '127.0.0.1', () => r(null)));
    const back = /** @type {any} */ (await second);
    assert.equal(back.path, '/inbox');
    assert.equal(back.badge, 'ok');
    console.log('Comms Desktop (Tauri) smoke test passed');
  } finally {
    stopping = true;
    app.kill('SIGKILL');
    server.close();
    server.closeAllConnections();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
