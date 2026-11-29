/**
 * Failover routing across the Macs (channel connections) behind one inbox.
 *
 * An inbox can have more than one connection. There are two reasons to add one:
 *
 *  1. **A backup Mac for the same number.** Two Macs signed in to the same
 *     Apple ID both serve the same iMessage address. If the primary goes
 *     offline, the backup sends the reply and the customer can't tell. This is
 *     the seamless case, and it's always on once a backup exists.
 *
 *  2. **A pool of different numbers.** Several numbers feed one inbox. Each
 *     conversation sticks to the number it arrived on. Sending from a
 *     different number when that one is down changes who the customer sees the
 *     reply come from, so it only happens when the inbox opts in
 *     (`failoverAcrossNumbers`), and never for group chats (a group lives on
 *     the Apple ID that's in it).
 *
 * With a single connection none of this changes anything: the only candidate
 * is returned, healthy or not, and the outbound processor parks the message
 * until it comes back, exactly as before.
 *
 * Everything here is pure so it can be tested without a database.
 */

import { normalizeAddress } from './bluebubbles/helpers.js';

/** The fields routing needs from a `channel_connections` row. */
export interface RoutableConnection {
  id: string;
  status: string;
  lastHeartbeatAt: Date | null;
  /** Lower goes first. 0 = primary. */
  priority: number;
  /** The iMessage address (phone or email) this Mac serves, when known. */
  address: string | null;
  /** Operator switch: a paused connection is never picked while anything else is up. */
  paused?: boolean;
}

/**
 * How long a heartbeat stays good. The sweep runs every 60s, so three missed
 * ticks is a Mac that's genuinely gone rather than one slow request.
 */
export const HEALTH_STALE_MS = 3 * 60_000;

export function isHealthy(conn: RoutableConnection, now: number = Date.now()): boolean {
  if (conn.paused) return false;
  if (conn.status !== 'connected') return false;
  if (!conn.lastHeartbeatAt) return false;
  return now - conn.lastHeartbeatAt.getTime() <= HEALTH_STALE_MS;
}

/** Comparable form of the address a Mac serves, or null when unknown. */
export function connectionAddressKey(address: string | null | undefined): string | null {
  const raw = address?.trim();
  return raw ? normalizeAddress(raw).value : null;
}

/** True when two connections are known to serve the same number. */
export function sameNumber(a: RoutableConnection, b: RoutableConnection): boolean {
  if (a.id === b.id) return true;
  const na = connectionAddressKey(a.address);
  const nb = connectionAddressKey(b.address);
  return na !== null && na === nb;
}

export interface RouteOptions {
  /**
   * The connection this conversation lives on (the last one that carried
   * traffic for it). Null for a brand-new conversation.
   */
  preferredId?: string | null;
  /** Inbox setting: allow replying from a different number when the conversation's is down. */
  acrossNumbers?: boolean;
  /** Group chats can't move between Apple IDs. */
  isGroup?: boolean;
  now?: number;
}

export interface RouteDecision<T extends RoutableConnection> {
  /** Connections to try, best first. Never empty when `connections` isn't. */
  candidates: T[];
  /** The connection the conversation would normally use. */
  home: T | undefined;
  /** True when the first candidate isn't `home`. */
  failedOver: boolean;
  /** True when the first candidate serves a different number from `home`. */
  changesNumber: boolean;
  /** True when no candidate is healthy; the first one is a best-effort park target. */
  allDown: boolean;
}

function byPriority<T extends RoutableConnection>(a: T, b: T): number {
  return a.priority - b.priority || a.id.localeCompare(b.id);
}

/**
 * Order the connections a message should be attempted through.
 *
 * - The "home" connection is the preferred one if it still exists, otherwise
 *   the primary (lowest priority).
 * - Healthy connections on the same number as home come first, primary first.
 *   A backup Mac for the same number beats the home Mac only when home is down,
 *   but the primary always wins back once it recovers.
 * - Then, if allowed, healthy connections on other numbers.
 * - If nothing is healthy, home alone: the caller parks the message on it and
 *   retries, which is what a single-Mac install has always done.
 */
export function rankConnections<T extends RoutableConnection>(
  connections: readonly T[],
  opts: RouteOptions = {},
): RouteDecision<T> {
  const now = opts.now ?? Date.now();
  const sorted = [...connections].sort(byPriority);
  const preferred = opts.preferredId ? sorted.find((c) => c.id === opts.preferredId) : undefined;
  const home = preferred ?? sorted.find((c) => !c.paused) ?? sorted[0];
  if (!home) {
    return {
      candidates: [],
      home: undefined,
      failedOver: false,
      changesNumber: false,
      allDown: true,
    };
  }

  const healthy = sorted.filter((c) => isHealthy(c, now));
  const sameNum = healthy.filter((c) => sameNumber(c, home));
  const others =
    opts.acrossNumbers && !opts.isGroup ? healthy.filter((c) => !sameNumber(c, home)) : [];

  const candidates = [...sameNum, ...others];
  if (candidates.length === 0) {
    return { candidates: [home], home, failedOver: false, changesNumber: false, allDown: true };
  }
  const first = candidates[0]!;
  return {
    candidates,
    home,
    failedOver: first.id !== home.id,
    changesNumber: !sameNumber(first, home),
    allDown: false,
  };
}

/** What to call a Mac in an alert: its label, else its server's host name. */
export function connectionDisplayName(c: {
  label?: string | null;
  serverUrl?: string | null;
}): string {
  const label = c.label?.trim();
  if (label) return label;
  try {
    if (c.serverUrl) return new URL(c.serverUrl).host;
  } catch {
    /* not a URL — fall through */
  }
  return 'a backup Mac';
}

type Describable = RoutableConnection & { label?: string | null; serverUrl?: string | null };

/** One line for the operator about what an outage means for an inbox right now. */
export function describeFailover<T extends Describable>(
  down: T,
  connections: readonly T[],
  opts: { acrossNumbers?: boolean; now?: number } = {},
): string {
  const now = opts.now ?? Date.now();
  const others = connections.filter((c) => c.id !== down.id && isHealthy(c, now)).sort(byPriority);
  const sameNum = others.filter((c) => sameNumber(c, down));
  if (sameNum[0]) {
    return `Replies are going out through ${connectionDisplayName(sameNum[0])} on the same number.`;
  }
  if (others[0] && opts.acrossNumbers) {
    return `Replies to one-to-one chats are going out from ${connectionDisplayName(others[0])}, a different number. Group chats wait for this Mac.`;
  }
  if (others[0]) {
    return 'Another number in this inbox is online, but failover across numbers is off, so replies on this number wait for this Mac.';
  }
  return 'No backup is online, so replies are queued until a Mac comes back.';
}
