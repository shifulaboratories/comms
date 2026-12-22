import { open, type RelayEvent, type SealedEvent } from '@comms/connect';
import type { Relay } from './settings.js';

export class RelayError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export async function relayRequest<T>(
  relay: { url: string; token?: string },
  method: string,
  path: string,
  body?: unknown,
  opts: { timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<T> {
  const timeout = AbortSignal.timeout(opts.timeoutMs ?? 15_000);
  let res: Response;
  try {
    res = await fetch(`${relay.url}${path}`, {
      method,
      headers: {
        ...(relay.token ? { authorization: `Bearer ${relay.token}` } : {}),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: opts.signal ? AbortSignal.any([timeout, opts.signal]) : timeout,
    });
  } catch {
    throw new RelayError('Could not reach the relay. Check its address.', 'unreachable', 0);
  }
  const data = (await res.json().catch(() => null)) as
    | (T & { error?: { code?: string; message?: string } })
    | null;
  if (!res.ok || !data)
    throw new RelayError(
      data?.error?.message ??
        `The relay answered with ${res.status}. Is this a Comms Connect address?`,
      data?.error?.code ?? 'error',
      res.status,
    );
  return data;
}

/** Events waiting at the relay, opened. Ones this key can't open are reported back as `unreadable`. */
export async function collectEvents(
  relay: Relay,
  waitSeconds: number,
  signal?: AbortSignal,
): Promise<{ events: RelayEvent[]; unreadable: string[] }> {
  const { events: sealed } = await relayRequest<{ events: SealedEvent[] }>(
    relay,
    'GET',
    `/v1/events?wait=${waitSeconds}`,
    undefined,
    { timeoutMs: (waitSeconds + 15) * 1000, signal },
  );
  const events: RelayEvent[] = [];
  const unreadable: string[] = [];
  for (const e of sealed) {
    try {
      events.push(JSON.parse(open(relay.keys, e.id, e.sealed)) as RelayEvent);
    } catch {
      unreadable.push(e.id);
    }
  }
  return { events, unreadable };
}

export async function ackEvents(relay: Relay, ids: string[]): Promise<void> {
  if (ids.length) await relayRequest(relay, 'POST', '/v1/events/ack', { ids });
}
