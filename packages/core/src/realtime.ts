import { getRedis, createRedis } from './redis.js';
import { enqueueIntegration } from './queue.js';

/**
 * Lightweight realtime fan-out over Redis pub/sub. The worker and API publish
 * events; the web service's SSE endpoint subscribes and streams to browsers.
 */
export type RealtimeEvent =
  | { type: 'message.created'; conversationId: string; inboxId: string; messageId: string }
  | { type: 'message.updated'; conversationId: string; inboxId: string; messageId: string }
  | { type: 'conversation.created'; conversationId: string; inboxId: string }
  | { type: 'conversation.updated'; conversationId: string; inboxId: string }
  | { type: 'typing'; conversationId: string; inboxId: string; isTyping: boolean }
  | {
      type: 'presence';
      conversationId: string;
      userId: string;
      userName: string;
      state: 'viewing' | 'typing' | 'left';
    }
  | { type: 'notification'; userId: string }
  | { type: 'connection.status'; connectionId: string; status: string };

export const RT_CHANNEL = 'comms:rt';

export async function publishEvent(event: RealtimeEvent): Promise<void> {
  await getRedis().publish(RT_CHANNEL, JSON.stringify(event));
  if (INTEGRATION_EVENTS.has(event.type)) {
    await forwardToIntegrations(event).catch(() => {});
  }
}

// ---- Apps & webhooks ------------------------------------------------------------

/** Realtime events that can become public events (message.*, conversation.*). */
const INTEGRATION_EVENTS = new Set<RealtimeEvent['type']>([
  'message.created',
  // Only failures become public events (message.failed); the rest are dropped cheaply.
  'message.updated',
  'conversation.created',
  'conversation.updated',
]);

/** Set by @comms/plugins while any app is enabled or any webhook endpoint is live. */
export const INTEGRATIONS_ACTIVE_KEY = 'comms:integrations:active';

let activeCache: { value: boolean; at: number } | null = null;

async function integrationsActive(): Promise<boolean> {
  if (activeCache && Date.now() - activeCache.at < 10_000) return activeCache.value;
  const value = (await getRedis().get(INTEGRATIONS_ACTIVE_KEY)) === '1';
  activeCache = { value, at: Date.now() };
  return value;
}

/**
 * Hand an event to the integrations worker — but only when something is
 * listening. With no app or webhook configured this is one cached Redis GET
 * every ten seconds and nothing else: integrations stay strictly opt-in.
 */
async function forwardToIntegrations(event: RealtimeEvent | ContactSignal): Promise<void> {
  if (!(await integrationsActive())) return;
  await enqueueIntegration({ type: 'realtime', event, at: Date.now() });
}

/** A contact change, forwarded to apps and webhooks only (browsers don't need it). */
export type ContactSignal = { type: 'contact.created' | 'contact.updated'; contactId: string };

/**
 * Tell apps and webhooks that a contact was created or edited. A no-op unless
 * an app or webhook is live, and never throws: callers fire and forget.
 */
export async function signalContactChange(
  contactId: string,
  kind: 'created' | 'updated',
): Promise<void> {
  await forwardToIntegrations({ type: `contact.${kind}`, contactId }).catch(() => {});
}

/**
 * Subscribe to realtime events. Returns an unsubscribe function.
 *
 * All subscribers in this process share ONE Redis connection: a subscribed
 * ioredis client can't run commands, so it must be dedicated — but it does not
 * need to be per-caller. The previous implementation opened a new Redis
 * connection per SSE stream (i.e. per browser tab), which is a connection-count
 * cliff on any managed Redis. The shared client lazily connects on the first
 * subscriber and quits when the last one leaves.
 */
const handlers = new Set<(event: RealtimeEvent) => void>();
let shared: ReturnType<typeof createRedis> | null = null;

function ensureSharedSubscriber() {
  if (shared) return;
  shared = createRedis();
  void shared.subscribe(RT_CHANNEL);
  shared.on('message', (_channel, message) => {
    let event: RealtimeEvent;
    try {
      event = JSON.parse(message) as RealtimeEvent;
    } catch {
      return; // malformed payload
    }
    for (const h of handlers) {
      try {
        h(event);
      } catch {
        // one bad handler must not break the fan-out
      }
    }
  });
}

export function subscribeEvents(handler: (event: RealtimeEvent) => void): () => void {
  ensureSharedSubscriber();
  handlers.add(handler);
  return () => {
    handlers.delete(handler);
    if (handlers.size === 0 && shared) {
      void shared.quit();
      shared = null;
    }
  };
}
