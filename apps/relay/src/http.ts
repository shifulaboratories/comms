import { createServer, type Server } from 'node:http';
import type { Relay } from './relay.js';

const MAX_BODY = 1024 * 1024;

/** Serve a relay over Node's http, streaming nothing and buffering at most 1 MB. */
export function serveRelay(relay: Relay, opts: { publicUrl: string; trustProxy: boolean }): Server {
  return createServer((req, res) => {
    void (async () => {
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const c of req as AsyncIterable<Buffer>) {
        size += c.length;
        if (size > MAX_BODY) {
          res.writeHead(413, { connection: 'close' }).end();
          return;
        }
        chunks.push(c);
      }
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers))
        if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(', ') : v);
      const gone = new AbortController();
      res.on('close', () => gone.abort());
      const method = req.method ?? 'GET';
      const forwarded = String(req.headers['x-forwarded-for'] ?? '')
        .split(',')
        .pop()
        ?.trim();
      const response = await relay.handle(
        new Request(new URL(req.url ?? '/', opts.publicUrl), {
          method,
          headers,
          body: method === 'GET' || method === 'HEAD' ? undefined : Buffer.concat(chunks),
          signal: gone.signal,
        }),
        (opts.trustProxy && forwarded) || req.socket.remoteAddress || 'unknown',
      );
      if (res.destroyed) return;
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    })().catch(() => {
      if (!res.headersSent) res.writeHead(400);
      res.end();
    });
  });
}
