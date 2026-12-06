'use client';

import { useMemo, useSyncExternalStore } from 'react';

/**
 * Realtime patches, laid over whatever the server last rendered.
 *
 * Instead of re-rendering every server component when a message arrives, the
 * realtime provider fetches just the rows that changed and puts them here. The
 * list, the sidebar and the open thread read their server props through the
 * hooks below, which swap in a patched copy where one is newer.
 *
 * "Newer" without trusting clocks: a patch wins if it was fetched after the
 * component received its server props, or if its own `updatedAt` is later
 * than the server copy's. So a fresh server render (navigation, an action's
 * revalidate) quietly retires every patch it already includes.
 */

interface Stamped<T> {
  value: T;
  fetchedAt: number;
}

interface Versioned {
  id: string;
  updatedAt?: Date | string | null;
}

type Counts = Record<string, number>;

interface LiveState {
  rows: Map<string, Stamped<Versioned>>;
  gone: Map<string, number>;
  counts: Stamped<Counts> | null;
  viewCounts: Stamped<Record<string, number>> | null;
  /** conversation id → message id → message */
  messages: Map<string, Map<string, Stamped<Versioned & { createdAt: Date | string }>>>;
}

let state: LiveState = {
  rows: new Map(),
  gone: new Map(),
  counts: null,
  viewCounts: null,
  messages: new Map(),
};
let version = 0;
const listeners = new Set<() => void>();

function emit() {
  version += 1;
  for (const l of listeners) l();
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

const getVersion = () => version;

export function useLiveVersion(): number {
  return useSyncExternalStore(subscribe, getVersion, () => 0);
}

export interface LivePatch {
  rows?: Versioned[];
  gone?: string[];
  counts?: Counts;
  viewCounts?: Record<string, number>;
  messages?: Record<string, (Versioned & { createdAt: Date | string })[]>;
}

export function applyLivePatch(patch: LivePatch, fetchedAt = Date.now()) {
  const next: LiveState = {
    rows: new Map(state.rows),
    gone: new Map(state.gone),
    counts: patch.counts ? { value: patch.counts, fetchedAt } : state.counts,
    viewCounts: patch.viewCounts ? { value: patch.viewCounts, fetchedAt } : state.viewCounts,
    messages: new Map(state.messages),
  };
  for (const r of patch.rows ?? []) {
    next.rows.set(r.id, { value: r, fetchedAt });
    next.gone.delete(r.id);
  }
  for (const id of patch.gone ?? []) next.gone.set(id, fetchedAt);
  for (const [conversationId, list] of Object.entries(patch.messages ?? {})) {
    const inner = new Map(next.messages.get(conversationId) ?? []);
    for (const m of list) inner.set(m.id, { value: m, fetchedAt });
    next.messages.set(conversationId, inner);
  }
  state = next;
  emit();
}

/**
 * The server's own copy of each row, as the list last received it. Not an
 * overlay: it only answers "what did this row look like before?" for
 * `knownRow` and `patchRow`.
 */
const baseline = new Map<string, Versioned>();

export function rememberBaseline(rows: Versioned[]) {
  for (const r of rows) baseline.set(r.id, r);
}

/** The latest known copy of a row: a patch if there is one, else the server's. */
export function knownRow<T extends Versioned>(id: string): T | undefined {
  return (state.rows.get(id)?.value ?? baseline.get(id)) as T | undefined;
}

/** A local edit that should show at once, before the server confirms it. */
export function patchRow<T extends Versioned>(id: string, update: (row: T) => T) {
  const current = knownRow<T>(id);
  if (!current) return;
  const updated = update(current);
  if (updated === current) return;
  state = {
    ...state,
    rows: new Map(state.rows).set(id, { value: updated, fetchedAt: Date.now() }),
  };
  emit();
}

const time = (v: Date | string | null | undefined) => (v ? new Date(v).getTime() : 0);

function wins(patch: Stamped<Versioned>, server: Versioned | undefined, propsAt: number) {
  if (!server) return patch.fetchedAt > propsAt;
  return patch.fetchedAt > propsAt || time(patch.value.updatedAt) > time(server.updatedAt);
}

/** When a component got its server props — the line patches have to beat. */
export function usePropsTime(props: unknown): number {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => Date.now(), [props]);
}

/** Server list rows with newer patches swapped in and new conversations added. */
export function useLiveRows<T extends Versioned>(
  serverRows: T[],
  /**
   * What the "server props arrived" time is taken from. Defaults to the rows,
   * but a list that appends pages of its own passes its original server rows,
   * so loading a page doesn't make older patches look stale.
   */
  stampFrom: unknown = serverRows,
): T[] {
  const v = useLiveVersion();
  const propsAt = usePropsTime(stampFrom);
  return useMemo(() => {
    rememberBaseline(serverRows);
    const byId = new Map(serverRows.map((r) => [r.id, r]));
    const out: T[] = [];
    for (const r of serverRows) {
      const goneAt = state.gone.get(r.id);
      if (goneAt && goneAt > propsAt) continue;
      const patch = state.rows.get(r.id);
      out.push(patch && wins(patch, r, propsAt) ? (patch.value as T) : r);
    }
    for (const [id, patch] of state.rows) {
      if (!byId.has(id) && patch.fetchedAt > propsAt) out.push(patch.value as T);
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverRows, propsAt, v]);
}

export function useLiveCounts<T extends Counts>(server: T): T {
  const v = useLiveVersion();
  const propsAt = usePropsTime(server);
  return useMemo(() => {
    const c = state.counts;
    return c && c.fetchedAt > propsAt ? ({ ...server, ...c.value } as T) : server;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [server, propsAt, v]);
}

export function useLiveViewCounts<T extends { id: string; count: number }>(views: T[]): T[] {
  const v = useLiveVersion();
  const propsAt = usePropsTime(views);
  return useMemo(() => {
    const c = state.viewCounts;
    if (!c || c.fetchedAt <= propsAt) return views;
    return views.map((view) => (view.id in c.value ? { ...view, count: c.value[view.id]! } : view));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [views, propsAt, v]);
}

/**
 * The thread's server page with patched and newly arrived messages merged in,
 * in time order. Only messages at or after the page's first one are added, so
 * a patch can't wedge itself above history that hasn't been loaded.
 */
export function useLiveMessages<T extends Versioned & { createdAt: Date | string }>(
  conversationId: string,
  serverMessages: T[],
): T[] {
  const v = useLiveVersion();
  const propsAt = usePropsTime(serverMessages);
  return useMemo(() => {
    const patches = state.messages.get(conversationId);
    if (!patches || patches.size === 0) return serverMessages;
    const first = serverMessages[0] ? time(serverMessages[0].createdAt) : 0;
    const byId = new Map(serverMessages.map((m) => [m.id, m]));
    let changed = false;
    const out = serverMessages.map((m) => {
      const p = patches.get(m.id);
      if (p && wins(p, m, propsAt)) {
        changed = true;
        return p.value as T;
      }
      return m;
    });
    for (const [id, p] of patches) {
      if (byId.has(id) || p.fetchedAt <= propsAt) continue;
      if (time(p.value.createdAt) < first) continue;
      out.push(p.value as T);
      changed = true;
    }
    if (!changed) return serverMessages;
    return out.sort((a, b) => time(a.createdAt) - time(b.createdAt));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId, serverMessages, propsAt, v]);
}
