// @ts-check
/**
 * Launches a built Comms Desktop against a stand-in Comms server and walks the
 * first run: connect screen → type the address → the inbox loads with the
 * desktop bridge → the server goes away → the offline screen.
 *
 *   npm run dist:linux -- --dir
 *   xvfb-run -a node test/smoke.js dist/linux-unpacked/comms-desktop
 */
'use strict';

const { _electron: electron } = require('playwright-core');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');

(async () => {
  const executablePath = process.argv[2];
  if (!executablePath) throw new Error('usage: node test/smoke.js <path to built app>');

  const server = http.createServer((req, res) => {
    if (req.url === '/api/health') {
      res.setHeader('content-type', 'application/json');
      return res.end(JSON.stringify({ status: 'ok', service: 'comms-web' }));
    }
    res.setHeader('content-type', 'text/html');
    res.end(`<!doctype html><title>Comms</title><p id="d"></p><script>
      document.getElementById('d').textContent = typeof window.commsDesktop + ',' + typeof require;
      window.commsDesktop && window.commsDesktop.setBadge(3);
    </script>`);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', () => r(null)));
  const port = /** @type {import('node:net').AddressInfo} */ (server.address()).port;

  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'comms-desktop-'));
  const app = await electron.launch({
    executablePath,
    args: ['--no-sandbox'],
    env: { ...process.env, HOME: home, XDG_CONFIG_HOME: home, APPDATA: home },
  });
  try {
    const win = await app.firstWindow();
    await win.waitForSelector('#address');
    await win.fill('#address', `127.0.0.1:${port}`);
    await win.click('#go');
    await win.waitForURL(/\/inbox$/, { timeout: 15_000 });
    // The page sees the bridge and no Node.
    assert.equal(await win.textContent('#d'), 'object,undefined');
    const saved = JSON.parse(
      fs.readFileSync(path.join(home, 'Comms Desktop', 'settings.json'), 'utf8'),
    );
    assert.equal(saved.serverUrl, `http://127.0.0.1:${port}`);

    server.close();
    server.closeAllConnections();
    await win.reload().catch(() => {});
    await win.waitForSelector('#retry', { timeout: 15_000 });
    assert.equal(await win.textContent('#server'), `127.0.0.1:${port}`);
    console.log('Comms Desktop smoke test passed');
  } finally {
    await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    await app.close().catch(() => {});
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
