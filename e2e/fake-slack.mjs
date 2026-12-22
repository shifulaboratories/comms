// @ts-check
/**
 * A stand-in for Slack: the Web API methods Comms calls, and a Socket Mode
 * WebSocket to push events down. Tests drive it directly:
 *
 *   slack.push('events_api', payload)  → resolves once Comms acknowledged it
 *   slack.calls                        → every Web API call Comms made
 */
import http from 'node:http';
import { createHash } from 'node:crypto';

export async function startFakeSlack({ email = 'jane@example.test' } = {}) {
  /** @type {{ method: string, token: string, body: Record<string, string>, ts: string }[]} */
  const calls = [];
  /** @type {Set<import('node:stream').Duplex>} */
  const sockets = new Set();
  /** @type {Map<string, () => void>} */
  const acks = new Map();
  let n = 0;
  let port = 0;

  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const method = (req.url ?? '').replace('/api/', '');
      const token = (req.headers.authorization ?? '').replace('Bearer ', '');
      const body = Object.fromEntries(new URLSearchParams(raw));
      const ts = `1700000000.${String(++n).padStart(6, '0')}`;
      calls.push({ method, token, body, ts });
      const wanted = method === 'apps.connections.open' ? 'xapp-e2e' : 'xoxb-e2e';
      /** @type {Record<string, object>} */
      const answers = {
        'auth.test': { team_id: 'T1', team: 'Acme', user: 'comms' },
        'apps.connections.open': { url: `ws://127.0.0.1:${port}/socket` },
        'conversations.list': { channels: [{ id: 'C0E2ECHAN', name: 'customers' }] },
        'conversations.join': {},
        'conversations.info': { channel: { name: 'customers', is_member: true } },
        'users.info': {
          user: { id: body.user, team_id: 'T1', profile: { display_name: 'jane', email } },
        },
        'chat.postMessage': { ts, channel: 'C0E2ECHAN' },
        'chat.postEphemeral': {},
        'chat.update': {},
        'reactions.add': {},
      };
      const answer =
        token !== wanted
          ? { ok: false, error: 'invalid_auth' }
          : answers[method]
            ? { ok: true, ...answers[method] }
            : { ok: false, error: 'unknown_method' };
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(answer));
    });
  });

  // Just enough of RFC 6455 for small text frames.
  server.on('upgrade', (req, socket) => {
    const accept = createHash('sha1')
      .update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64');
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => sockets.delete(socket));
    let buf = Buffer.alloc(0);
    socket.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      while (buf.length >= 6) {
        const extended = (buf[1] & 0x7f) === 126;
        const len = extended ? buf.readUInt16BE(2) : buf[1] & 0x7f;
        const start = extended ? 8 : 6;
        if (buf.length < start + len) return;
        const mask = buf.subarray(start - 4, start);
        const data = buf.subarray(start, start + len).map((b, i) => b ^ mask[i % 4]);
        const opcode = buf[0] & 0xf;
        buf = buf.subarray(start + len);
        if (opcode === 8) socket.end();
        if (opcode !== 1) continue;
        const { envelope_id } = JSON.parse(Buffer.from(data).toString('utf8'));
        acks.get(envelope_id)?.();
        acks.delete(envelope_id);
      }
    });
    write(socket, { type: 'hello', num_connections: sockets.size });
  });

  /** @param {import('node:stream').Duplex} socket @param {unknown} message */
  function write(socket, message) {
    const data = Buffer.from(JSON.stringify(message));
    const head =
      data.length < 126
        ? Buffer.from([0x81, data.length])
        : Buffer.from([0x81, 126, data.length >> 8, data.length & 0xff]);
    socket.write(Buffer.concat([head, data]));
  }

  await new Promise((r) => server.listen(0, '127.0.0.1', () => r(undefined)));
  const address = server.address();
  port = typeof address === 'object' && address ? address.port : 0;

  return {
    url: `http://127.0.0.1:${port}/api`,
    calls,
    get connected() {
      return sockets.size > 0;
    },
    /** @param {'events_api' | 'interactive'} type @param {unknown} payload */
    async push(type, payload) {
      const envelope_id = `env-${++n}`;
      const [socket] = sockets;
      if (!socket) throw new Error('Comms is not connected to Slack');
      const acked = new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('not acknowledged')), 10_000);
        acks.set(envelope_id, () => {
          clearTimeout(timer);
          resolve(undefined);
        });
      });
      write(socket, { type, envelope_id, payload, accepts_response_payload: false });
      await acked;
    },
    async close() {
      for (const s of sockets) s.destroy();
      await new Promise((r) => server.close(() => r(undefined)));
    },
  };
}
