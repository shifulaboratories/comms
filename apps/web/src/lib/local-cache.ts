'use client';

import { useSyncExternalStore } from 'react';
import { clearStores, getAll, putMany } from './local-db';

/**
 * The browser's own copy of the inbox: list rows, the latest page of the
 * threads you opened most recently, and the folder counts.
 *
 * It exists so Comms can draw something real the instant you open it or
 * open a thread nobody prefetched, and keep showing it while the server
 * catches up (or when it's unreachable). It is never the source of truth:
 * every server render and realtime patch overwrites it.
 *
 * Scoped to one signed-in user. A different user, a schema change, a
 * workspace that turned the copy off, or signing out wipes it.
 */

/** Bump when what's stored changes shape. */
const SCHEMA = 1;
const MAX_THREADS = 50;
const MAX_ROWS = 2000;
const FLUSH_MS = 400;

export interface CachedThread<M = unknown> {
  conversationId: string;
  /** The name the header shows. */
  title: string | null;
  messages: M[];
  hasEarlier: boolean;
  earlierCursor: string | null;
  /** When it was last on screen; the oldest fall out first. */
  viewedAt: number;
  /**
   * Everything else the conversation screen draws (header, details, the
   * composer's settings), so the thread can open with no page render. Its
   * own message list is left empty: `messages` above is the live one.
   */
  page?: unknown;
  /** When `page` was fetched. */
  pageAt?: number;
}

interface Meta {
  schema: number;
  userId: string;
  /** Server time of the last successful catch-up. */
  watermark: string | null;
  counts: Record<string, number> | null;
}

type Row = { id: string; lastMessageAt?: Date | string | null; createdAt?: Date | string | null };

/**
 * 'unknown' until the layout says whether the workspace allows a copy:
 * writes made before then are held in memory and only reach disk once it's
 * 'on' (an 'off' throws them away).
 */
let mode: 'unknown' | 'on' | 'off' = 'unknown';
let ready = false;
let meta: Meta | null = null;
let rows = new Map<string, Row>();
let threads = new Map<string, CachedThread>();
let version = 0;
const listeners = new Set<() => void>();
let initFor: string | null = null;

const pendingRows = new Map<string, Row>();
const pendingRowDeletes = new Set<string>();
const pendingThreads = new Map<string, CachedThread>();
const pendingThreadDeletes = new Set<string>();
let metaDirty = false;
let flushTimer: ReturnType<typeof setTimeout> | null = null;

function emit() {
  version += 1;
  for (const l of listeners) l();
}

/** Re-renders when the cache finishes loading or changes. */
export function useLocalCacheVersion(): number {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => version,
    () => 0,
  );
}

export function localCacheReady(): boolean {
  return ready;
}

export function localCacheEnabled(): boolean {
  return mode === 'on';
}

const writable = () => mode !== 'off';

/**
 * Load the copy into memory for this user, or wipe it when it belongs to
 * someone else, predates the current shape, or the workspace switched it off.
 */
export async function initLocalCache(opts: { userId: string; enabled: boolean }): Promise<void> {
  const key = `${opts.userId}:${opts.enabled}`;
  if (initFor === key) return;
  initFor = key;
  if (!opts.enabled) {
    mode = 'off';
    dropPending();
    rows = new Map();
    threads = new Map();
    meta = null;
    await clearStores();
    ready = true;
    emit();
    return;
  }
  if (meta && meta.userId !== opts.userId) {
    // A different person on this browser: nothing of the last one's stays.
    dropPending();
    rows = new Map();
    threads = new Map();
  }
  const stored = await getAll<Meta>('meta');
  const m = stored.get('meta');
  if (!m || m.schema !== SCHEMA || m.userId !== opts.userId) {
    await clearStores();
    meta = { schema: SCHEMA, userId: opts.userId, watermark: null, counts: null };
    // What this session already wrote in memory goes to the fresh store.
    for (const [id, r] of rows) pendingRows.set(id, r);
    for (const [id, t] of threads) pendingThreads.set(id, t);
  } else {
    meta = m;
    const [r, t] = await Promise.all([getAll<Row>('rows'), getAll<CachedThread>('threads')]);
    // Anything written while we were loading is newer than what's on disk.
    for (const [id, row] of r) if (!rows.has(id)) rows.set(id, row);
    for (const [id, thread] of t) if (!threads.has(id)) threads.set(id, thread);
  }
  metaDirty = true;
  mode = 'on';
  ready = true;
  scheduleFlush();
  emit();
}

function dropPending() {
  pendingRows.clear();
  pendingRowDeletes.clear();
  pendingThreads.clear();
  pendingThreadDeletes.clear();
  metaDirty = false;
}

/** Every cached list row, newest activity first. */
export function cachedRows<T extends Row>(): T[] {
  return Array.from(rows.values()).sort((a, b) => activity(b) - activity(a)) as T[];
}

export function cachedRow<T extends Row>(id: string): T | undefined {
  return rows.get(id) as T | undefined;
}

export function cachedThread<M>(conversationId: string): CachedThread<M> | undefined {
  return threads.get(conversationId) as CachedThread<M> | undefined;
}

/** Ids of the threads kept on disk, so a catch-up can bring their messages too. */
export function cachedThreadIds(): string[] {
  return Array.from(threads.keys());
}

export function cachedCounts(): Record<string, number> | null {
  return meta?.counts ?? null;
}

export function localWatermark(): string | null {
  return meta?.watermark ?? null;
}

export function rememberRows(list: Row[]): void {
  if (!writable() || list.length === 0) return;
  for (const r of list) {
    rows.set(r.id, r);
    pendingRows.set(r.id, r);
    pendingRowDeletes.delete(r.id);
  }
  scheduleFlush();
}

export function forgetRows(ids: string[]): void {
  if (!writable() || ids.length === 0) return;
  for (const id of ids) {
    rows.delete(id);
    threads.delete(id);
    pendingRows.delete(id);
    pendingRowDeletes.add(id);
    pendingThreads.delete(id);
    pendingThreadDeletes.add(id);
  }
  scheduleFlush();
}

export function rememberThread<M>(
  thread: Omit<CachedThread<M>, 'viewedAt'> & { viewedAt?: number },
) {
  if (!writable()) return;
  const prev = threads.get(thread.conversationId);
  const next: CachedThread = {
    ...prev,
    ...thread,
    title: thread.title ?? prev?.title ?? null,
    viewedAt: thread.viewedAt ?? Date.now(),
  };
  threads.set(thread.conversationId, next);
  pendingThreads.set(thread.conversationId, next);
  pendingThreadDeletes.delete(thread.conversationId);
  scheduleFlush();
}

/**
 * Keep the screen data for a thread (see `CachedThread.page`). Seeds the
 * thread's messages when this device has none yet, without counting it as
 * viewed, so a thread warmed for j/k is the first to make room.
 */
export function rememberThreadPage<M extends { id: string; createdAt: Date | string }>(
  conversationId: string,
  page: unknown,
  fetched: {
    at: number;
    title: string | null;
    messages: M[];
    hasEarlier: boolean;
    earlierCursor: string | null;
  },
): void {
  if (!writable()) return;
  const prev = threads.get(conversationId);
  if (prev) {
    const next: CachedThread = { ...prev, page, pageAt: fetched.at };
    threads.set(conversationId, next);
    pendingThreads.set(conversationId, next);
    mergeThreadMessages(conversationId, fetched.messages);
  } else {
    const next: CachedThread = {
      conversationId,
      title: fetched.title,
      messages: fetched.messages,
      hasEarlier: fetched.hasEarlier,
      earlierCursor: fetched.earlierCursor,
      viewedAt: 0,
      page,
      pageAt: fetched.at,
    };
    threads.set(conversationId, next);
    pendingThreads.set(conversationId, next);
  }
  scheduleFlush();
}

/**
 * Merge changed messages into a cached thread (from a realtime patch or a
 * catch-up) without marking it as viewed.
 */
export function mergeThreadMessages<M extends { id: string; createdAt: Date | string }>(
  conversationId: string,
  changed: M[],
): void {
  const t = threads.get(conversationId) as CachedThread<M> | undefined;
  if (!writable() || !t || changed.length === 0) return;
  const byId = new Map(t.messages.map((m) => [m.id, m]));
  for (const m of changed) byId.set(m.id, m);
  const first = t.messages[0] ? time(t.messages[0].createdAt) : 0;
  const messages = Array.from(byId.values())
    // Never wedge a message above history the copy doesn't hold.
    .filter((m) => !t.hasEarlier || time(m.createdAt) >= first)
    .sort((a, b) => time(a.createdAt) - time(b.createdAt));
  const next = { ...t, messages } as CachedThread;
  threads.set(conversationId, next);
  pendingThreads.set(conversationId, next);
  scheduleFlush();
}

export function rememberCounts(counts: Record<string, number>): void {
  if (mode !== 'on' || !meta) return;
  meta = { ...meta, counts };
  metaDirty = true;
  scheduleFlush();
}

export function setLocalWatermark(serverNow: string): void {
  if (mode !== 'on' || !meta) return;
  meta = { ...meta, watermark: serverNow };
  metaDirty = true;
  scheduleFlush();
}

/** Signing out: nothing of this user's may outlive the session on this machine. */
export async function clearLocalCache(): Promise<void> {
  rows = new Map();
  threads = new Map();
  meta = null;
  dropPending();
  initFor = null;
  mode = 'unknown';
  await clearStores();
  emit();
}

function scheduleFlush() {
  // Nothing reaches disk until we know the workspace allows it.
  if (mode !== 'on') return;
  flushTimer ??= setTimeout(() => void flush(), FLUSH_MS);
}

async function flush(): Promise<void> {
  flushTimer = null;
  prune();
  const rowPuts = Array.from(pendingRows);
  const rowDeletes = Array.from(pendingRowDeletes);
  const threadPuts = Array.from(pendingThreads);
  const threadDeletes = Array.from(pendingThreadDeletes);
  pendingRows.clear();
  pendingRowDeletes.clear();
  pendingThreads.clear();
  pendingThreadDeletes.clear();
  const writes: Promise<boolean>[] = [];
  if (rowPuts.length || rowDeletes.length) writes.push(putMany('rows', rowPuts, rowDeletes));
  if (threadPuts.length || threadDeletes.length)
    writes.push(putMany('threads', threadPuts, threadDeletes));
  if (metaDirty && meta) {
    metaDirty = false;
    writes.push(putMany('meta', [['meta', meta]]));
  }
  await Promise.all(writes);
}

/** Keep the copy bounded: the most recent threads and rows only. */
function prune() {
  if (threads.size > MAX_THREADS) {
    const oldest = Array.from(threads.values())
      .sort((a, b) => a.viewedAt - b.viewedAt)
      .slice(0, threads.size - MAX_THREADS);
    for (const t of oldest) {
      threads.delete(t.conversationId);
      pendingThreads.delete(t.conversationId);
      pendingThreadDeletes.add(t.conversationId);
    }
  }
  if (rows.size > MAX_ROWS) {
    const oldest = Array.from(rows.values())
      .sort((a, b) => activity(a) - activity(b))
      .slice(0, rows.size - MAX_ROWS);
    for (const r of oldest) {
      if (threads.has(r.id)) continue;
      rows.delete(r.id);
      pendingRows.delete(r.id);
      pendingRowDeletes.add(r.id);
    }
  }
}

const time = (v: Date | string | null | undefined) => (v ? new Date(v).getTime() : 0);
const activity = (r: Row) => time(r.lastMessageAt ?? r.createdAt);
