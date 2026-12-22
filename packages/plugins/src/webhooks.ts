import { decryptSecret, encryptSecret, loadConfig, randomToken } from '@comms/core';
import {
  and,
  apiTokens,
  desc,
  eq,
  getDb,
  oauthGrants,
  lt,
  sql,
  webhookDeliveries,
  webhookEndpoints,
  type WebhookEndpoint,
} from '@comms/db';
import {
  COMMS_EVENT_TYPES,
  signPayload,
  SIGNATURE_HEADER,
  type CommsEvent,
} from '@comms/plugin-sdk';
import { refreshActiveFlag } from './store.js';

/** After this many failed deliveries in a row (each already retried), the endpoint is paused. */
export const MAX_CONSECUTIVE_FAILURES = 25;

export interface WebhookEndpointView {
  id: string;
  url: string;
  description: string | null;
  events: string[];
  enabled: boolean;
  disabledReason: string | null;
  consecutiveFailures: number;
  lastDeliveryAt: string | null;
  lastStatus: number | null;
  /** 'zapier' | 'make' | 'n8n' | 'api' for subscriptions an automation tool made; null otherwise. */
  source: string | null;
  createdAt: string;
}

function view(e: WebhookEndpoint): WebhookEndpointView {
  return {
    id: e.id,
    url: e.url,
    description: e.description,
    events: e.events,
    enabled: e.enabled,
    disabledReason: e.disabledReason,
    consecutiveFailures: e.consecutiveFailures,
    lastDeliveryAt: e.lastDeliveryAt?.toISOString() ?? null,
    lastStatus: e.lastStatus,
    source: e.source ?? null,
    createdAt: e.createdAt.toISOString(),
  };
}

export function validateWebhookInput(input: { url: string; events: string[] }): string | null {
  let u: URL;
  try {
    u = new URL(input.url);
  } catch {
    return 'Enter a full URL, e.g. https://example.com/hooks/comms.';
  }
  const local = ['localhost', '127.0.0.1'].includes(u.hostname);
  if (u.protocol !== 'https:' && !(local && u.protocol === 'http:'))
    return 'Webhook URLs must use https.';
  if (!input.events.length) return 'Pick at least one event.';
  for (const e of input.events) {
    if (e !== '*' && !(COMMS_EVENT_TYPES as readonly string[]).includes(e))
      return `Unknown event "${e}".`;
  }
  return null;
}

export async function listWebhookEndpoints(): Promise<WebhookEndpointView[]> {
  const rows = await getDb().select().from(webhookEndpoints).orderBy(webhookEndpoints.createdAt);
  return rows.map(view);
}

export async function createWebhookEndpoint(
  input: { url: string; events: string[]; description?: string | null },
  userId: string | null,
): Promise<
  { ok: true; endpoint: WebhookEndpointView; secret: string } | { ok: false; error: string }
> {
  const error = validateWebhookInput(input);
  if (error) return { ok: false, error };
  const secret = `whsec_${randomToken(32)}`;
  const [row] = await getDb()
    .insert(webhookEndpoints)
    .values({
      url: input.url,
      events: [...new Set(input.events)],
      description: input.description?.trim() || null,
      secretEncrypted: encryptSecret(secret, loadConfig().appSecret),
      createdBy: userId,
    })
    .returning();
  await refreshActiveFlag();
  return { ok: true, endpoint: view(row!), secret };
}

export async function updateWebhookEndpoint(
  id: string,
  input: { url?: string; events?: string[]; description?: string | null; enabled?: boolean },
): Promise<{ ok: true; endpoint: WebhookEndpointView } | { ok: false; error: string }> {
  const [cur] = await getDb()
    .select()
    .from(webhookEndpoints)
    .where(eq(webhookEndpoints.id, id))
    .limit(1);
  if (!cur) return { ok: false, error: 'No such webhook endpoint.' };
  const next = { url: input.url ?? cur.url, events: input.events ?? cur.events };
  const error = validateWebhookInput(next);
  if (error) return { ok: false, error };
  const [row] = await getDb()
    .update(webhookEndpoints)
    .set({
      url: next.url,
      events: [...new Set(next.events)],
      description:
        input.description === undefined ? cur.description : input.description?.trim() || null,
      enabled: input.enabled ?? cur.enabled,
      // Turning it back on clears the auto-pause.
      ...(input.enabled ? { consecutiveFailures: 0, disabledReason: null } : {}),
    })
    .where(eq(webhookEndpoints.id, id))
    .returning();
  await refreshActiveFlag();
  return { ok: true, endpoint: view(row!) };
}

export async function deleteWebhookEndpoint(id: string): Promise<boolean> {
  const res = await getDb()
    .delete(webhookEndpoints)
    .where(eq(webhookEndpoints.id, id))
    .returning({ id: webhookEndpoints.id });
  await refreshActiveFlag();
  return res.length > 0;
}

export async function rotateWebhookSecret(id: string): Promise<string | null> {
  const secret = `whsec_${randomToken(32)}`;
  const res = await getDb()
    .update(webhookEndpoints)
    .set({ secretEncrypted: encryptSecret(secret, loadConfig().appSecret) })
    .where(eq(webhookEndpoints.id, id))
    .returning({ id: webhookEndpoints.id });
  return res.length ? secret : null;
}

export async function recentDeliveries(endpointId: string, limit = 20) {
  const rows = await getDb()
    .select()
    .from(webhookDeliveries)
    .where(eq(webhookDeliveries.endpointId, endpointId))
    .orderBy(desc(webhookDeliveries.createdAt))
    .limit(limit);
  return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }));
}

/** Endpoints that want this event type, enabled only. */
export async function endpointsFor(type: string): Promise<{ id: string }[]> {
  const rows = await getDb()
    .select({ id: webhookEndpoints.id, events: webhookEndpoints.events })
    .from(webhookEndpoints)
    .where(eq(webhookEndpoints.enabled, true));
  return rows.filter((r) => r.events.includes('*') || r.events.includes(type));
}

export class RetryableDeliveryError extends Error {}

/**
 * POST one event to one endpoint. Throws RetryableDeliveryError on failure so
 * the queue retries with backoff; the final failure counts toward the
 * auto-pause.
 */
export async function deliverWebhook(
  endpointId: string,
  event: CommsEvent,
  attempt: number,
  isFinalAttempt: boolean,
  f: typeof fetch = fetch,
): Promise<{ ok: boolean; status: number | null }> {
  const db = getDb();
  const [ep] = await db
    .select()
    .from(webhookEndpoints)
    .where(eq(webhookEndpoints.id, endpointId))
    .limit(1);
  if (!ep || !ep.enabled) return { ok: true, status: null }; // removed or paused since: drop quietly
  if (ep.ownerTokenId && !(await hookOwnerActive(ep.ownerTokenId))) {
    // The token that subscribed was revoked: the subscription goes with it.
    await db.delete(webhookEndpoints).where(eq(webhookEndpoints.id, endpointId));
    await refreshActiveFlag();
    return { ok: true, status: null };
  }
  const body = JSON.stringify(event);
  const secret = decryptSecret(ep.secretEncrypted, loadConfig().appSecret);
  const started = Date.now();
  let status: number | null = null;
  let error: string | null = null;
  try {
    const res = await f(ep.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'user-agent': 'Comms-Webhooks/1',
        [SIGNATURE_HEADER]: await signPayload(secret, body),
        'comms-event-id': event.id,
        'comms-event-type': event.type,
      },
      body,
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000),
    });
    status = res.status;
    if (!res.ok) error = `HTTP ${res.status}`;
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  }
  const ok = error === null;
  if (status === 410 && ep.source) {
    // REST hooks: 410 Gone means the Zap/scenario/workflow was turned off or
    // deleted. Unsubscribe instead of retrying (Zapier's documented contract).
    await db.delete(webhookEndpoints).where(eq(webhookEndpoints.id, endpointId));
    await refreshActiveFlag();
    return { ok: true, status };
  }
  await db.insert(webhookDeliveries).values({
    endpointId,
    eventId: event.id,
    eventType: event.type,
    ok,
    responseStatus: status,
    error,
    attempt,
    durationMs: Date.now() - started,
  });
  if (ok) {
    await db
      .update(webhookEndpoints)
      .set({ lastDeliveryAt: new Date(), lastStatus: status, consecutiveFailures: 0 })
      .where(eq(webhookEndpoints.id, endpointId));
    return { ok, status };
  }
  if (isFinalAttempt) {
    const failures = ep.consecutiveFailures + 1;
    const pause = failures >= MAX_CONSECUTIVE_FAILURES;
    await db
      .update(webhookEndpoints)
      .set({
        lastDeliveryAt: new Date(),
        lastStatus: status,
        consecutiveFailures: failures,
        ...(pause
          ? {
              enabled: false,
              disabledReason: `Paused after ${failures} failed deliveries in a row (${error}).`,
            }
          : {}),
      })
      .where(eq(webhookEndpoints.id, endpointId));
    if (pause) await refreshActiveFlag();
  }
  throw new RetryableDeliveryError(error ?? 'delivery failed');
}

/** Send a signed test event right now (no queue), for the "Send test" button. */
export async function sendTestWebhook(endpointId: string) {
  const event: CommsEvent = {
    id: `evt_test_${randomToken(8)}`,
    type: 'message.received',
    createdAt: new Date().toISOString(),
    data: {
      message: {
        id: 'msg_test',
        conversationId: 'conv_test',
        direction: 'inbound',
        text: 'This is a test event from Comms.',
        sender: null,
        attachments: [],
        createdAt: new Date().toISOString(),
      },
    },
  };
  try {
    const r = await deliverWebhook(endpointId, event, 1, false);
    return { ok: r.ok, status: r.status, error: null as string | null };
  } catch (err) {
    return { ok: false, status: null, error: (err as Error).message };
  }
}

export async function pruneDeliveries(days = 14): Promise<void> {
  await getDb()
    .delete(webhookDeliveries)
    .where(lt(webhookDeliveries.createdAt, sql`now() - make_interval(days => ${days})`));
}

// ---- REST hooks (Zapier, Make, n8n) ------------------------------------------------

export const HOOK_SOURCES = ['zapier', 'make', 'n8n', 'api'] as const;
export type HookSource = (typeof HOOK_SOURCES)[number];

/** Is the API token or OAuth grant that made a hook still live? */
async function hookOwnerActive(tokenId: string): Promise<boolean> {
  const db = getDb();
  const [tok] = await db
    .select({ revokedAt: apiTokens.revokedAt })
    .from(apiTokens)
    .where(eq(apiTokens.id, tokenId))
    .limit(1);
  if (tok) return tok.revokedAt === null;
  const [grant] = await db
    .select({ revokedAt: oauthGrants.revokedAt })
    .from(oauthGrants)
    .where(eq(oauthGrants.id, tokenId))
    .limit(1);
  return grant ? grant.revokedAt === null : false;
}

/**
 * Subscribe a URL to events on behalf of an API token (the REST hook pattern
 * Zapier, Make and n8n use for instant triggers). Same signing and retries as
 * a webhook endpoint; shown in Settings → Webhooks with its source.
 */
export async function createHookSubscription(input: {
  url: string;
  events: string[];
  source?: string | null;
  ownerTokenId: string;
  userId: string;
}): Promise<
  { ok: true; endpoint: WebhookEndpointView; secret: string } | { ok: false; error: string }
> {
  const source = (HOOK_SOURCES as readonly string[]).includes(input.source ?? '')
    ? (input.source as HookSource)
    : 'api';
  const error = validateWebhookInput(input);
  if (error) return { ok: false, error };
  const secret = `whsec_${randomToken(32)}`;
  const label = { zapier: 'Zapier', make: 'Make', n8n: 'n8n', api: 'API' }[source];
  const [row] = await getDb()
    .insert(webhookEndpoints)
    .values({
      url: input.url,
      events: [...new Set(input.events)],
      description: `${label} subscription`,
      secretEncrypted: encryptSecret(secret, loadConfig().appSecret),
      createdBy: input.userId,
      source,
      ownerTokenId: input.ownerTokenId,
    })
    .returning();
  await refreshActiveFlag();
  return { ok: true, endpoint: view(row!), secret };
}

/** Hooks this token made. */
export async function listHookSubscriptions(ownerTokenId: string): Promise<WebhookEndpointView[]> {
  const rows = await getDb()
    .select()
    .from(webhookEndpoints)
    .where(eq(webhookEndpoints.ownerTokenId, ownerTokenId))
    .orderBy(webhookEndpoints.createdAt);
  return rows.map(view);
}

/** Unsubscribe. Only the token that subscribed can remove its hook. */
export async function deleteHookSubscription(id: string, ownerTokenId: string): Promise<boolean> {
  const res = await getDb()
    .delete(webhookEndpoints)
    .where(and(eq(webhookEndpoints.id, id), eq(webhookEndpoints.ownerTokenId, ownerTokenId)))
    .returning({ id: webhookEndpoints.id });
  await refreshActiveFlag();
  return res.length > 0;
}
