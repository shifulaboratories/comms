/**
 * Exercises the compiled nodes with stand-ins for n8n's function contexts,
 * checking the requests they make to Comms and what they return.
 *
 *   npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { Comms } = require('../dist/nodes/Comms/Comms.node.js');
const { CommsTrigger, verifyCommsSignature } = require('../dist/nodes/Comms/CommsTrigger.node.js');
const { normalizeBaseUrl } = require('../dist/nodes/Comms/GenericFunctions.js');
const { CommsApi } = require('../dist/credentials/CommsApi.credentials.js');

const pkg = require('../package.json');

function fakeApi(routes) {
  const calls = [];
  const helpers = {
    async httpRequestWithAuthentication(credentialType, opts) {
      assert.equal(credentialType, 'commsApi');
      calls.push(opts);
      const key = `${opts.method} ${opts.url}`;
      if (!(key in routes)) throw new Error(`unexpected ${key}`);
      const r = routes[key];
      return typeof r === 'function' ? r(opts) : r;
    },
    returnJsonArray: (items) => items.map((json) => ({ json })),
  };
  const credentials = { baseUrl: 'comms.shop.test/', apiToken: 't' };
  return { calls, helpers, getCredentials: async () => credentials };
}

function execContext(api, params, items = [{ json: {} }]) {
  return {
    ...api,
    getInputData: () => items,
    getNodeParameter: (name, _i, fallback) => (name in params ? params[name] : fallback),
    getNode: () => ({ name: 'Comms' }),
    continueOnFail: () => false,
  };
}

test('package is set up as an n8n community node', () => {
  assert.ok(pkg.keywords.includes('n8n-community-node-package'));
  assert.ok(pkg.name.startsWith('n8n-nodes-'));
  assert.deepEqual(Object.keys(pkg.dependencies ?? {}), [], 'no runtime dependencies');
  for (const f of [...pkg.n8n.nodes, ...pkg.n8n.credentials]) assert.ok(require.resolve(`../${f}`));
});

test('base URL normalisation', () => {
  assert.equal(normalizeBaseUrl('comms.shop.test/'), 'https://comms.shop.test');
  assert.equal(normalizeBaseUrl('https://c.test/api/v1/'), 'https://c.test');
  assert.equal(normalizeBaseUrl('http://localhost:3000'), 'http://localhost:3000');
});

test('credential sends a bearer token and tests /me', () => {
  const c = new CommsApi();
  assert.equal(c.authenticate.properties.headers.Authorization, '=Bearer {{$credentials.apiToken}}');
  assert.equal(c.test.request.url, '/me');
});

test('send a message', async () => {
  const api = fakeApi({ 'POST /conversations/cnv_1/messages': { messageId: 'msg_1', queued: true } });
  const ctx = execContext(api, { resource: 'message', operation: 'send', conversationId: 'cnv_1', body: 'Shipped!' });
  const [out] = await new Comms().execute.call(ctx);
  assert.deepEqual(out, [{ json: { messageId: 'msg_1', queued: true }, pairedItem: { item: 0 } }]);
  assert.equal(api.calls[0].baseURL, 'https://comms.shop.test/api/v1');
  assert.deepEqual(api.calls[0].body, { body: 'Shipped!' });
});

test('text someone new leaves out an empty inbox', async () => {
  const api = fakeApi({ 'POST /conversations': { conversationId: 'cnv_9', existing: false } });
  const ctx = execContext(api, { resource: 'message', operation: 'start', address: '+15555550123', body: 'Hi', inboxId: '' });
  await new Comms().execute.call(ctx);
  assert.deepEqual(api.calls[0].body, { address: '+15555550123', body: 'Hi' });
});

test('update conversation maps Unassigned to null and refuses an empty update', async () => {
  const api = fakeApi({ 'PATCH /conversations/%231042': (o) => ({ id: 'cnv_1', ...o.body }) });
  const ctx = execContext(api, {
    resource: 'conversation',
    operation: 'update',
    conversationId: '#1042',
    updateFields: { status: 'closed', assignee: '__unassigned' },
  });
  const [out] = await new Comms().execute.call(ctx);
  assert.deepEqual(api.calls[0].body, { status: 'closed', assignee: null });
  assert.equal(out[0].json.status, 'closed');

  const empty = execContext(api, { resource: 'conversation', operation: 'update', conversationId: 'cnv_1', updateFields: {} });
  await assert.rejects(new Comms().execute.call(empty), /at least one field/);
});

test('tag and find return lists as items', async () => {
  const api = fakeApi({
    'POST /conversations/cnv_1/tags': { tags: ['vip', 'refund'] },
    'GET /contacts': { contacts: [{ id: 'ctc_1' }, { id: 'ctc_2' }], truncated: false },
  });
  await new Comms().execute.call(
    execContext(api, { resource: 'conversation', operation: 'tag', conversationId: 'cnv_1', add: 'vip, refund', remove: '' }),
  );
  assert.deepEqual(api.calls[0].body, { add: ['vip', 'refund'], remove: [], createMissing: true });
  const [found] = await new Comms().execute.call(execContext(api, { resource: 'contact', operation: 'find', query: 'Jamie' }));
  assert.deepEqual(found.map((r) => r.json.id), ['ctc_1', 'ctc_2']);
  assert.deepEqual(api.calls[1].qs, { query: 'Jamie' });
});

test('trigger subscribes with its events, stores the secret and unsubscribes', async () => {
  const api = fakeApi({
    'POST /hooks': { id: 'whk_1', secret: 'whsec_abc' },
    'GET /hooks': { hooks: [{ id: 'whk_1', url: 'https://n8n.test/webhook/x' }] },
    'DELETE /hooks/whk_1': null,
  });
  const staticData = {};
  const hookCtx = {
    ...api,
    getWorkflowStaticData: () => staticData,
    getNodeWebhookUrl: () => 'https://n8n.test/webhook/x',
    getNodeParameter: (name) => (name === 'events' ? ['message.received', 'note.created'] : undefined),
  };
  const m = new CommsTrigger().webhookMethods.default;
  assert.equal(await m.checkExists.call(hookCtx), false);
  assert.equal(await m.create.call(hookCtx), true);
  assert.deepEqual(api.calls[0].body, {
    url: 'https://n8n.test/webhook/x',
    events: ['message.received', 'note.created'],
    source: 'n8n',
  });
  assert.deepEqual(staticData, { hookId: 'whk_1', secret: 'whsec_abc' });
  assert.equal(await m.checkExists.call(hookCtx), true);
  assert.equal(await m.delete.call(hookCtx), true);
  assert.deepEqual(staticData, {});
});

function sign(secret, raw, t = Math.floor(Date.now() / 1000)) {
  return `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex')}`;
}

test('trigger only accepts events signed with its secret', async () => {
  const event = { id: 'evt_1', type: 'message.received', data: { message: { text: 'hi' } } };
  const raw = JSON.stringify(event);
  let status = null;
  const ctx = (header) => ({
    helpers: { returnJsonArray: (items) => items.map((json) => ({ json })) },
    getNodeParameter: () => true,
    getWorkflowStaticData: () => ({ secret: 'whsec_abc' }),
    getRequestObject: () => ({ rawBody: Buffer.from(raw), body: event, headers: { 'comms-signature': header } }),
    getResponseObject: () => ({ status: (s) => ((status = s), { json: () => {} }) }),
  });
  const ok = await new CommsTrigger().webhook.call(ctx(sign('whsec_abc', raw)));
  assert.deepEqual(ok.workflowData, [[{ json: event }]]);
  const bad = await new CommsTrigger().webhook.call(ctx(sign('wrong', raw)));
  assert.deepEqual(bad, { noWebhookResponse: true });
  assert.equal(status, 401);
  assert.equal(verifyCommsSignature('whsec_abc', raw, sign('whsec_abc', raw, 1000)), false, 'too old');
});
