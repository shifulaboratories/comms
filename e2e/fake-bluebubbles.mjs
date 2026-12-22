// @ts-check
/**
 * A stand-in for BlueBubbles, just enough of its REST API for Comms to connect,
 * import history, send, and receive. Tests drive it directly:
 *
 *   bb.inbound(from, text)  → posts a `new-message` webhook to every registered URL
 *   bb.sent                 → what Comms asked to send
 */
import http from 'node:http';

/** @param {{ port?: number, password?: string }} [opts] */
export async function startFakeBlueBubbles(opts = {}) {
  const password = opts.password ?? 'e2e-bb-password';
  /** @type {{ id: number, url: string, events: string[] }[]} */
  let hooks = [];
  /** @type {any[]} */
  const history = [];
  /** @type {any[]} */
  const sent = [];
  /** @type {any[]} */
  const contacts = [];
  let n = 1;

  const chat = (/** @type {string} */ addr) => ({
    guid: `iMessage;-;${addr}`,
    chatIdentifier: addr,
    displayName: '',
    participants: [{ address: addr, service: 'iMessage' }],
    style: 45,
  });
  const message = (
    /** @type {{ addr: string, text: string, fromMe?: boolean, tempGuid?: string, at?: number }} */ m,
  ) => ({
    guid: `e2e-msg-${n++}`,
    text: m.text,
    isFromMe: !!m.fromMe,
    handle: { address: m.addr, service: 'iMessage' },
    chats: [chat(m.addr)],
    attachments: [],
    dateCreated: m.at ?? Date.now(),
    tempGuid: m.tempGuid ?? null,
  });

  /** @param {http.ServerResponse} res @param {unknown} data */
  function reply(res, data, status = 200) {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ status, message: status < 400 ? 'Success' : 'Error', data }));
  }

  const server = http.createServer((req, res) => {
    let raw = '';
    req.setEncoding('latin1'); // uploads are binary
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://bb');
      if (url.searchParams.get('password') !== password) return reply(res, null, 401);
      const path = url.pathname.replace(/^\/api\/v1\//, '');
      const m = req.method;
      if (path === 'message/attachment') {
        const field = (/** @type {string} */ name) =>
          new RegExp(`name="${name}"\\r\\n\\r\\n([^\\r]*)`).exec(raw)?.[1];
        const addr = String(field('chatGuid')).split(';').pop() ?? '';
        const msg = message({ addr, text: '', fromMe: true, tempGuid: field('tempGuid') });
        sent.push({
          chatGuid: field('chatGuid'),
          tempGuid: field('tempGuid'),
          fileName: /filename="([^"]*)"/.exec(raw)?.[1],
        });
        history.push(msg);
        return reply(res, msg);
      }
      const body = raw ? JSON.parse(Buffer.from(raw, 'latin1').toString('utf8')) : {};

      if (path === 'ping') return reply(res, 'pong');
      if (path === 'server/info') {
        return reply(res, {
          os_version: '15.1',
          server_version: '1.9.9',
          private_api: false,
          detected_imessage: 'shop@example.test',
        });
      }
      if (path === 'webhook' && m === 'GET') return reply(res, hooks);
      if (path === 'webhook' && m === 'POST') {
        const hook = { id: hooks.length + 1, url: body.url, events: body.events };
        hooks.push(hook);
        return reply(res, hook);
      }
      if (path.startsWith('webhook/') && m === 'DELETE') {
        hooks = hooks.filter((h) => String(h.id) !== path.split('/')[1]);
        return reply(res, null);
      }
      if (path === 'message/text') {
        const addr = String(body.chatGuid).split(';').pop() ?? '';
        const msg = message({ addr, text: body.message, fromMe: true, tempGuid: body.tempGuid });
        sent.push(body);
        history.push(msg);
        return reply(res, msg);
      }
      if (path === 'chat/new') {
        const addr = String(body.addresses[0]);
        // Numbers ending in 404 have no iMessage.
        if (addr.endsWith('404')) {
          res.writeHead(500, { 'content-type': 'application/json' });
          return res.end(
            JSON.stringify({
              status: 500,
              message: 'Message Send Error',
              error: { type: 'iMessage Error', error: 'Failed to create chat' },
            }),
          );
        }
        const msg = message({ addr, text: body.message, fromMe: true, tempGuid: body.tempGuid });
        sent.push({ ...body, chatGuid: chat(addr).guid, newChat: true });
        history.push(msg);
        return reply(res, { ...chat(addr), lastMessage: msg });
      }
      if (path === 'chat/query') {
        const addrs = [...new Set(history.map((h) => h.handle.address))];
        return reply(
          res,
          addrs.map((a) => ({
            ...chat(a),
            lastMessage: history.filter((h) => h.handle.address === a).at(-1),
          })),
        );
      }
      const chatMessages = /^chat\/(.+)\/message$/.exec(path);
      if (chatMessages) {
        const guid = decodeURIComponent(chatMessages[1]);
        // Like the real server: `after`, `sort`, `offset` and `limit`. The
        // history API never reports tempGuids — only live webhooks do.
        const after = Number(url.searchParams.get('after') ?? '') || 0;
        const desc = url.searchParams.get('sort') === 'DESC';
        const offset = Number(url.searchParams.get('offset') ?? '') || 0;
        const limit = Number(url.searchParams.get('limit') ?? '') || 100;
        const matching = history
          .filter((h) => h.chats[0].guid === guid && h.dateCreated > after)
          .sort((a, b) => (desc ? b.dateCreated - a.dateCreated : a.dateCreated - b.dateCreated))
          .slice(offset, offset + limit)
          .map((h) => ({ ...h, tempGuid: null }));
        return reply(res, matching);
      }
      if (/^chat\/.+\/read$/.test(path)) return reply(res, null);
      if (path === 'contact' || path === 'contact/query') return reply(res, contacts);
      if (path.startsWith('message/')) {
        const guid = decodeURIComponent(path.slice('message/'.length));
        return reply(res, history.find((h) => h.guid === guid) ?? null);
      }
      return reply(res, null, 404);
    });
  });

  await new Promise((r) => server.listen(opts.port ?? 0, '127.0.0.1', () => r(undefined)));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;

  return {
    url: `http://127.0.0.1:${port}`,
    password,
    sent,
    get hooks() {
      return hooks;
    },
    /** A message the customer sent before Comms was connected (history import). */
    seed(
      /** @type {string} */ from,
      /** @type {string} */ text,
      /** @type {{ fromMe?: boolean, at?: number }} */ opts = {},
    ) {
      history.push(message({ addr: from, text, ...opts }));
    },
    /** A name in the Mac's address book, so the inbox shows people, not numbers. */
    contact(/** @type {string} */ address, /** @type {string} */ first, last = '') {
      contacts.push({
        phoneNumbers: [{ address }],
        emails: [],
        firstName: first,
        lastName: last,
        displayName: `${first} ${last}`.trim(),
      });
    },
    /** Everything the Mac has, in the order it arrived. */
    history,
    /**
     * A customer texts in while the webhook can't reach Comms (Mac restarting,
     * server down): the Mac has it, Comms doesn't yet. Returns the message.
     */
    missed(/** @type {string} */ from, /** @type {string} */ text, at = Date.now()) {
      const msg = message({ addr: from, text, at });
      history.push(msg);
      return msg;
    },
    /** Forget every registered webhook, as a reinstalled BlueBubbles does. */
    forgetWebhooks() {
      hooks = [];
    },
    /** A customer texts in now: deliver it like BlueBubbles does. */
    async inbound(/** @type {string} */ from, /** @type {string} */ text) {
      const msg = message({ addr: from, text });
      history.push(msg);
      for (const h of hooks) {
        const res = await fetch(h.url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ type: 'new-message', data: msg }),
        });
        if (!res.ok) throw new Error(`webhook ${res.status}: ${await res.text()}`);
      }
      return hooks.length;
    },
    close: () => new Promise((r) => server.close(() => r(undefined))),
  };
}
