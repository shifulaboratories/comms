'use strict';

/**
 * Runs the Zapier app through Zapier's own runtime (createAppTester) against
 * a small fake Comms, checking the requests it makes and what it returns.
 *
 *   npm test
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const zapier = require('zapier-platform-core');
const App = require('../index');

const appTester = zapier.createAppTester(App);
const TOKEN = 'comms_pat_test';
const calls = [];
let server;
let base;

function reply(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(body === undefined ? '' : JSON.stringify(body));
}

before(async () => {
  server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const url = new URL(req.url, 'http://x');
      const body = raw ? JSON.parse(raw) : undefined;
      calls.push({ method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), body, auth: req.headers.authorization });
      if (req.headers.authorization !== `Bearer ${TOKEN}`)
        return reply(res, 401, { error: { status: 401, message: 'Invalid or expired token.' } });
      const p = url.pathname;
      if (p === '/api/v1/me') return reply(res, 200, { id: 'usr_1', name: 'Alex', email: 'alex@shop.test' });
      if (p === '/api/v1/hooks' && req.method === 'POST')
        return reply(res, 201, { id: 'whk_1', hook: { id: 'whk_1' }, secret: 'whsec_x' });
      if (p === '/api/v1/hooks/whk_1' && req.method === 'DELETE') return reply(res, 204);
      if (p === '/api/v1/hooks/sample')
        return reply(res, 200, [{ id: 'evt_1', type: url.searchParams.get('event'), createdAt: 'x', data: {} }]);
      if (p === '/api/v1/conversations/cnv_1/messages' && req.method === 'POST')
        return reply(res, 201, { messageId: 'msg_1', queued: true, sendsInSeconds: 5 });
      if (p === '/api/v1/conversations' && req.method === 'POST')
        return reply(res, 201, { conversationId: 'cnv_9', existing: false });
      if (p === '/api/v1/conversations/cnv_1' && req.method === 'PATCH') return reply(res, 200, { id: 'cnv_1', ...body });
      if (p === '/api/v1/conversations/cnv_1/tags') return reply(res, 200, { tags: body.add });
      if (p === '/api/v1/conversations/cnv_404/notes')
        return reply(res, 404, { error: { status: 404, message: 'No conversation cnv_404.' } });
      if (p === '/api/v1/contacts') return reply(res, 200, { contacts: [{ id: 'ctc_1', name: 'Jamie' }], truncated: false });
      if (p === '/api/v1/tags') return reply(res, 200, { tags: [{ id: 'tag_1', name: 'vip' }] });
      return reply(res, 404, { error: { status: 404, message: `No route ${req.method} ${p}` } });
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => server.close());

const authData = () => ({ baseUrl: `${base}/`, apiToken: TOKEN });

test('connection test hits /api/v1/me with the token', async () => {
  const res = await appTester(App.authentication.test, { authData: authData() });
  assert.equal(res.name, 'Alex');
  assert.equal(calls.at(-1).auth, `Bearer ${TOKEN}`);
});

test('a bad token asks the user to reconnect', async () => {
  await assert.rejects(
    appTester(App.authentication.test, { authData: { baseUrl: base, apiToken: 'nope' } }),
    /rejected the API token/,
  );
});

test('instant trigger subscribes, lists samples, passes the event through and unsubscribes', async () => {
  const t = App.triggers.message_received.operation;
  const sub = await appTester(t.performSubscribe, {
    authData: authData(),
    targetUrl: 'https://hooks.zapier.com/hooks/standard/1/abc',
  });
  assert.equal(sub.id, 'whk_1');
  assert.deepEqual(calls.at(-1).body, {
    url: 'https://hooks.zapier.com/hooks/standard/1/abc',
    event: 'message.received',
    source: 'zapier',
  });

  const list = await appTester(t.performList, { authData: authData() });
  assert.equal(list[0].type, 'message.received');
  assert.deepEqual(calls.at(-1).query, { event: 'message.received' });

  const event = { id: 'evt_2', type: 'message.received', data: { message: { text: 'hi' } } };
  const out = await appTester(t.perform, { authData: authData(), cleanedRequest: event });
  assert.deepEqual(out, [event]);

  await appTester(t.performUnsubscribe, { authData: authData(), subscribeData: { id: 'whk_1' } });
  assert.equal(calls.at(-1).method, 'DELETE');
  assert.equal(calls.at(-1).path, '/api/v1/hooks/whk_1');
});

test('send message posts to the conversation', async () => {
  const res = await appTester(App.creates.send_message.operation.perform, {
    authData: authData(),
    inputData: { conversationId: 'cnv_1', body: 'Your order shipped!' },
  });
  assert.equal(res.messageId, 'msg_1');
  assert.deepEqual(calls.at(-1).body, { body: 'Your order shipped!' });
});

test('text someone new', async () => {
  const res = await appTester(App.creates.start_conversation.operation.perform, {
    authData: authData(),
    inputData: { address: '(555) 555-0123', body: 'Hi Jamie' },
  });
  assert.equal(res.conversationId, 'cnv_9');
});

test('update conversation sends only filled fields and maps unassigned to null', async () => {
  await appTester(App.creates.update_conversation.operation.perform, {
    authData: authData(),
    inputData: { conversationId: 'cnv_1', status: 'closed', priority: '', assignee: 'unassigned' },
  });
  assert.deepEqual(calls.at(-1).body, { status: 'closed', assignee: null });
});

test('tags accept comma text and lists', async () => {
  await appTester(App.creates.tag_conversation.operation.perform, {
    authData: authData(),
    inputData: { conversationId: 'cnv_1', add: 'vip, refund', remove: ['old'] },
  });
  assert.deepEqual(calls.at(-1).body, { add: ['vip', 'refund'], remove: ['old'], createMissing: true });
});

test('Comms errors surface with their message', async () => {
  await assert.rejects(
    appTester(App.creates.add_note.operation.perform, {
      authData: authData(),
      inputData: { conversationId: 'cnv_404', body: 'x' },
    }),
    /No conversation cnv_404/,
  );
});

test('find contact and the tag dropdown', async () => {
  const found = await appTester(App.searches.find_contact.operation.perform, {
    authData: authData(),
    inputData: { query: 'Jamie' },
  });
  assert.equal(found[0].id, 'ctc_1');
  const tags = await appTester(App.triggers.tag_list.operation.perform, { authData: authData() });
  assert.deepEqual(tags, [{ id: 'vip', name: 'vip' }]);
});

test('the app definition passes Zapier schema validation', () => {
  const schema = require('zapier-platform-core/src/tools/schema');
  assert.deepEqual(schema.validateApp(schema.prepareApp(App)), []);
});
