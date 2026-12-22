import { logger } from '@comms/core';
import {
  getLoadedByPluginId,
  signSlackRequest,
  slackCall,
  type LoadedPlugin,
} from '@comms/plugins';
import { socketSecret } from './socket-secret';

/**
 * Socket Mode: Comms dials out to Slack, so an instance on an office Mac with
 * no public address can still receive replies and button clicks.
 *
 * What arrives is handed to this server's own events route, so both ways in
 * run the same code inside a normal request. Several web replicas may each
 * hold a connection; Slack gives each event to one of them.
 *
 * Does nothing until the Slack app is installed with an app-level token.
 */

const log = logger.child({ module: 'chat.slack-socket' });
const CHECK_MS = 15_000;
const HELLO_MS = 20_000;
/**
 * A connection can die without closing (the Mac slept, the network changed),
 * and WebSocket gives no sign of it. So a new one replaces it every so often.
 */
const RENEW_MS = 10 * 60_000;

function localEventsUrl(): string {
  const bind = process.env.BIND_HOST;
  const host = !bind || bind === '0.0.0.0' || bind === '::' ? '127.0.0.1' : bind;
  return `http://${host.includes(':') ? `[${host}]` : host}:${process.env.PORT || 3000}/api/integrations/slack/events`;
}

interface Envelope {
  type?: string;
  reason?: string;
  envelope_id?: string;
  payload?: unknown;
}

export async function forwardEnvelope(type: string, payload: unknown): Promise<boolean> {
  const json = JSON.stringify(payload);
  const body = type === 'interactive' ? new URLSearchParams({ payload: json }).toString() : json;
  const timestamp = String(Math.floor(Date.now() / 1000));
  const res = await fetch(localEventsUrl(), {
    method: 'POST',
    headers: {
      'content-type':
        type === 'interactive' ? 'application/x-www-form-urlencoded' : 'application/json',
      'x-slack-request-timestamp': timestamp,
      'x-slack-signature': signSlackRequest(socketSecret(), timestamp, body),
    },
    body,
    signal: AbortSignal.timeout(30_000),
  });
  return res.ok;
}

class SlackSocket {
  private ws: WebSocket | null = null;
  private token = '';
  private connecting = false;
  private failures = 0;
  private retryAt = 0;
  private openedAt = 0;

  /** Bring the connection in line with the app's settings. */
  async tick(): Promise<void> {
    if (this.connecting) return;
    const app = await getLoadedByPluginId('slack');
    const token = app?.installation.enabled ? String(app.ctx.settings.appToken ?? '') : '';
    if (token !== this.token) {
      this.token = token;
      this.failures = 0;
      this.retryAt = 0;
      this.drop();
    }
    const fresh = this.ws && Date.now() - this.openedAt < RENEW_MS;
    if (!app || !token || fresh || Date.now() < this.retryAt) return;
    this.connecting = true;
    try {
      await this.connect(app, token);
      this.failures = 0;
    } catch (err) {
      this.failures++;
      this.retryAt = Date.now() + Math.min(300_000, 5000 * 2 ** this.failures);
      log.warn({ err: (err as Error).message }, 'could not open the Slack socket');
    } finally {
      this.connecting = false;
    }
  }

  private drop() {
    const ws = this.ws;
    this.ws = null;
    ws?.close();
  }

  private async connect(app: LoadedPlugin, token: string): Promise<void> {
    const { url } = await slackCall<{ url: string }>(app.ctx, 'apps.connections.open', {}, token);
    const ws = new WebSocket(url);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        ws.close();
        reject(new Error('Slack did not say hello'));
      }, HELLO_MS);
      ws.onmessage = (m) => {
        const e = parse(m.data);
        if (e?.type === 'hello') {
          clearTimeout(timer);
          resolve();
        } else if (e) void this.receive(ws, e);
      };
      ws.onerror = () => {
        clearTimeout(timer);
        reject(new Error('Slack closed the connection'));
      };
      ws.onclose = () => {
        clearTimeout(timer);
        reject(new Error('Slack closed the connection'));
        if (this.ws === ws) {
          this.ws = null;
          void this.tick().catch(() => {});
        }
      };
    });
    const previous = this.ws;
    this.ws = ws;
    this.openedAt = Date.now();
    previous?.close();
    log.info('connected to Slack (Socket Mode)');
  }

  private async receive(ws: WebSocket, e: Envelope): Promise<void> {
    if (e.type === 'disconnect') {
      // Slack recycles connections every few hours. Letting go of this one
      // opens the next; events in between are redelivered.
      if (this.ws === ws) {
        this.ws = null;
        void this.tick().catch(() => {});
      }
      ws.close();
      return;
    }
    if (!e.envelope_id) return;
    try {
      const ok =
        e.type === 'events_api' || e.type === 'interactive'
          ? await forwardEnvelope(e.type, e.payload)
          : true;
      // Unacknowledged envelopes come again, which is what a failure needs.
      if (ok && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ envelope_id: e.envelope_id }));
      }
    } catch (err) {
      log.warn({ err: (err as Error).message }, 'could not hand over a Slack event');
    }
  }

  stop() {
    this.token = '';
    this.drop();
  }
}

function parse(data: unknown): Envelope | null {
  try {
    return JSON.parse(String(data)) as Envelope;
  } catch {
    return null;
  }
}

/** Returns a function that stops it. */
export function startSlackSocket(): () => void {
  const socket = new SlackSocket();
  const tick = () =>
    socket
      .tick()
      .catch((err: Error) => log.warn({ err: err.message }, 'slack socket check failed'));
  void tick();
  const timer = setInterval(tick, CHECK_MS);
  timer.unref();
  return () => {
    clearInterval(timer);
    socket.stop();
  };
}
