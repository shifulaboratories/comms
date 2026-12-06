'use client';

import { useSyncExternalStore } from 'react';
import { toast } from 'sonner';
import * as server from '@/server/actions/inbox';
import { getAll, putMany } from '@/lib/local-db';
import { localCacheEnabled } from '@/lib/local-cache';

/**
 * Triage that keeps working without a connection.
 *
 * Close, snooze, assign, priority, tag, mute and read go through here instead of
 * calling the server action directly. Online, nothing changes: the action
 * runs and its result comes back. Offline (or when the request can't reach
 * the server), the change is kept in order, the screen already shows it, and
 * it is replayed the moment the connection is back. Undo works the same way,
 * because undo is just another change.
 *
 * Sending a message is never queued: a message that goes out minutes late,
 * after the conversation moved on, is worse than one that visibly didn't go.
 *
 * With the workspace's local copy on, the queue also survives a reload.
 */

type Result = server.ActionResult;
type UpdateInput = Parameters<typeof server.updateConversation>[0];
type BulkPatch = Parameters<typeof server.bulkUpdateConversations>[1];

export type QueuedOp =
  | { kind: 'update'; input: UpdateInput }
  | { kind: 'bulk'; ids: string[]; patch: BulkPatch }
  | { kind: 'tag'; conversationId: string; tagId: string; on?: boolean }
  | { kind: 'mute'; conversationId: string; muted: boolean }
  | { kind: 'read'; conversationId: string };

interface Entry {
  key: string;
  op: QueuedOp;
  at: number;
}

let queue: Entry[] = [];
let seq = 0;
let replaying: Promise<void> | null = null;
let online = true;
let version = 0;
const listeners = new Set<() => void>();

function emit() {
  version += 1;
  for (const l of listeners) l();
}

function isOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

/** A request that never reached the server, as opposed to one it refused. */
function isNetworkError(e: unknown): boolean {
  return isOffline() || e instanceof TypeError;
}

function perform(op: QueuedOp): Promise<Result> {
  switch (op.kind) {
    case 'update':
      return server.updateConversation(op.input);
    case 'bulk':
      return server.bulkUpdateConversations(op.ids, op.patch);
    case 'tag':
      return server.toggleTag(op.conversationId, op.tagId, op.on);
    case 'mute':
      return server.setMuted(op.conversationId, op.muted);
    case 'read':
      return server.markRead(op.conversationId);
  }
}

function enqueue(op: QueuedOp) {
  // Sortable keys, so a reload replays in the order things were done.
  const key = `${Date.now().toString(36).padStart(10, '0')}-${(seq++).toString(36).padStart(4, '0')}`;
  const entry: Entry = { key, op, at: Date.now() };
  queue.push(entry);
  if (localCacheEnabled()) void putMany('queue', [[key, entry]]);
  emit();
}

function drop(entry: Entry) {
  queue = queue.filter((e) => e !== entry);
  if (localCacheEnabled()) void putMany('queue', [], [entry.key]);
  emit();
}

/**
 * Run a change now, or keep it for later. Anything already waiting goes
 * first, so changes always reach the server in the order they were made.
 */
export async function runOrQueue(op: QueuedOp): Promise<Result & { queued?: boolean }> {
  if (queue.length > 0 || isOffline()) {
    enqueue(op);
    if (!isOffline()) void replayQueue();
    return { ok: true, queued: true };
  }
  try {
    return await perform(op);
  } catch (e) {
    if (!isNetworkError(e)) throw e;
    enqueue(op);
    return { ok: true, queued: true };
  }
}

/** Send what's waiting, oldest first. Stops (and keeps the rest) if the connection drops again. */
export function replayQueue(): Promise<void> {
  replaying ??= (async () => {
    let synced = 0;
    const failed: string[] = [];
    try {
      while (queue.length > 0 && !isOffline()) {
        const entry = queue[0]!;
        let res: Result;
        try {
          res = await perform(entry.op);
        } catch (e) {
          if (isNetworkError(e)) break;
          res = { ok: false, error: e instanceof Error ? e.message : 'Something went wrong' };
        }
        drop(entry);
        // Reads ride along without being counted: nobody thinks of them as changes.
        if (entry.op.kind === 'read') continue;
        if (res.ok) synced += 1;
        else failed.push(res.error);
      }
    } finally {
      replaying = null;
    }
    if (synced + failed.length === 0) return;
    if (failed.length === 0) {
      toast.success(`Synced ${plural(synced, 'change')} made offline`);
    } else {
      toast.error(`${plural(failed.length, 'offline change')} couldn't be applied`, {
        description: failed[0],
      });
    }
    // Put the screen back in step with what the server now holds, including
    // anything it refused.
    const { catchUp } = await import('@/lib/local-sync');
    await catchUp();
    window.dispatchEvent(new Event('comms:queue-replayed'));
  })();
  return replaying;
}

/** Pick up changes a previous visit queued but never sent. */
export async function loadQueue(): Promise<void> {
  if (localCacheEnabled()) {
    const stored = await getAll<Entry>('queue');
    const known = new Set(queue.map((e) => e.key));
    for (const e of stored.values()) if (!known.has(e.key)) queue.push(e);
    queue.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    emit();
  }
  if (queue.length > 0 && !isOffline()) void replayQueue();
}

/** Watch the connection: replay as soon as it's back. Returns a cleanup. */
export function watchConnection(): () => void {
  online = !isOffline();
  const onOnline = () => {
    online = true;
    emit();
    void replayQueue();
  };
  const onOffline = () => {
    online = false;
    emit();
  };
  window.addEventListener('online', onOnline);
  window.addEventListener('offline', onOffline);
  emit();
  return () => {
    window.removeEventListener('online', onOnline);
    window.removeEventListener('offline', onOffline);
  };
}

export interface QueueState {
  online: boolean;
  waiting: number;
}

let snapshot: QueueState = { online: true, waiting: 0 };
let snapshotAt = -1;

export function useOfflineQueue(): QueueState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => {
      if (snapshotAt !== version) {
        snapshot = { online, waiting: queue.filter((e) => e.op.kind !== 'read').length };
        snapshotAt = version;
      }
      return snapshot;
    },
    () => snapshot,
  );
}

/** For tests and sign-out. */
export function clearQueue() {
  queue = [];
  emit();
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

// Drop-in replacements for the server actions, same arguments and result.
export const updateConversation = (input: UpdateInput) => runOrQueue({ kind: 'update', input });
export const bulkUpdateConversations = (ids: string[], patch: BulkPatch) =>
  runOrQueue({ kind: 'bulk', ids, patch });
export const toggleTag = (conversationId: string, tagId: string, on?: boolean) =>
  runOrQueue({ kind: 'tag', conversationId, tagId, on });
export const setMuted = (conversationId: string, muted: boolean) =>
  runOrQueue({ kind: 'mute', conversationId, muted });
/** Reading a thread offline still clears it everywhere once back. */
export const markRead = (conversationId: string) => runOrQueue({ kind: 'read', conversationId });
