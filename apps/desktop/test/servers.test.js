// @ts-check
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { candidateUrls, isLocalHost, isComms, resolveServer, routeFrom } = require('../src/servers');

test('a .local name tries Comms for Mac’s port first, over http', () => {
  assert.deepEqual(candidateUrls('office-mac.local'), [
    'http://office-mac.local:3000',
    'http://office-mac.local',
    'https://office-mac.local',
  ]);
});

test('a public name tries https first', () => {
  assert.deepEqual(candidateUrls(' inbox.acme.com/inbox '), [
    'https://inbox.acme.com',
    'http://inbox.acme.com:3000',
    'http://inbox.acme.com',
  ]);
});

test('a full link is used as given, path dropped', () => {
  assert.deepEqual(candidateUrls('http://10.0.0.5:3000/inbox/abc'), ['http://10.0.0.5:3000']);
  assert.deepEqual(candidateUrls('https://abc.trycloudflare.com'), [
    'https://abc.trycloudflare.com',
  ]);
});

test('a host with a port tries http then https', () => {
  assert.deepEqual(candidateUrls('192.168.1.20:3001'), [
    'http://192.168.1.20:3001',
    'https://192.168.1.20:3001',
  ]);
});

test('nonsense gives nothing to try', () => {
  assert.deepEqual(candidateUrls(''), []);
  assert.deepEqual(candidateUrls('ftp://x'), []);
  assert.deepEqual(candidateUrls('javascript:alert(1)'), []);
});

test('local network hosts', () => {
  for (const h of [
    'localhost',
    'mac-mini.local',
    'macmini',
    '10.1.2.3',
    '192.168.0.4',
    '172.20.0.1',
  ]) {
    assert.equal(isLocalHost(h), true, h);
  }
  for (const h of ['inbox.acme.com', '8.8.8.8', '172.40.0.1'])
    assert.equal(isLocalHost(h), false, h);
});

/** @param {(req: http.IncomingMessage, res: http.ServerResponse) => void} handler */
async function serve(handler) {
  const server = http.createServer(handler);
  await new Promise((r) => server.listen(0, '127.0.0.1', () => r(null)));
  const port = /** @type {import('node:net').AddressInfo} */ (server.address()).port;
  return { port, close: () => new Promise((r) => server.close(() => r(null))) };
}

test('recognises Comms by its health route, and nothing else', async () => {
  const comms = await serve((req, res) => {
    if (req.url === '/api/health') {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ status: 'ok', service: 'comms-web' }));
    } else res.writeHead(404).end();
  });
  const other = await serve((_req, res) => res.end('{"status":"ok"}'));
  try {
    assert.equal(await isComms(`http://127.0.0.1:${comms.port}`), true);
    assert.equal(await isComms(`http://127.0.0.1:${other.port}`), false);
    assert.equal(await resolveServer(`127.0.0.1:${comms.port}`), `http://127.0.0.1:${comms.port}`);
    assert.equal(await resolveServer(`127.0.0.1:${other.port}`, { timeoutMs: 1000 }), null);
  } finally {
    await comms.close();
    await other.close();
  }
});

test('a pasted link to a page opens that page after connecting', () => {
  assert.equal(routeFrom('http://office-mac.local:3000/inbox/abc?x=1'), '/inbox/abc?x=1');
  assert.equal(routeFrom('office-mac.local:3000/invite/xyz'), '/invite/xyz');
  assert.equal(routeFrom('office-mac.local:3000'), null);
  assert.equal(routeFrom('https://inbox.acme.com/'), null);
  assert.equal(routeFrom('https://inbox.acme.com/api/health'), null);
});

const {
  compareVersions,
  compatibility,
  serverInfo,
  MIN_SERVER_VERSION,
} = require('../src/servers');

test('versions compare as numbers, pre-releases below their release', () => {
  assert.ok(compareVersions('0.10.0', '0.9.3') > 0);
  assert.equal(compareVersions('v1.2.0', '1.2'), 0);
  assert.ok(compareVersions('1.0.0-rc.1', '1.0.0') < 0);
});

test('the app and server agree, or one of them is told to update', () => {
  assert.equal(compatibility('0.2.0', { version: '0.2.0', minDesktopVersion: '0.1.0' }), 'ok');
  assert.equal(
    compatibility('0.1.0', { version: '0.5.0', minDesktopVersion: '0.3.0' }),
    'update-app',
  );
  assert.equal(
    compatibility('9.0.0', { version: '0.0.1', minDesktopVersion: '0.0.1' }),
    'update-server',
  );
  assert.equal(
    compatibility('0.1.0', { version: MIN_SERVER_VERSION, minDesktopVersion: '0.1.0' }),
    'ok',
  );
});

test('a server from before the handshake counts as 0.1.0', async () => {
  /** @type {any} */
  const fetchImpl = async () =>
    new Response(JSON.stringify({ status: 'ok', service: 'comms-web' }));
  assert.deepEqual(await serverInfo('http://x', { fetchImpl }), {
    version: '0.1.0',
    minDesktopVersion: '0.1.0',
  });
  /** @type {any} */
  const notComms = async () => new Response(JSON.stringify({ ok: true }));
  assert.equal(await serverInfo('http://x', { fetchImpl: notComms }), null);
});
