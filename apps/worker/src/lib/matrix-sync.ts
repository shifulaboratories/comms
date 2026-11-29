import { getDb, eq } from '@comms/db';
import { channelConnections } from '@comms/db';
import {
  type MatrixEvent,
  type MatrixSyncResponse,
  type RoomMeta,
  type MatrixClient,
  MatrixError,
  MATRIX_ROOM_BATCH,
  SYNC_FILTER,
  roomMetaFromState,
  cleanDisplayName,
  enabledNetworksOf,
  describeMatrixError,
  enqueueInbound,
  publishEvent,
  getRedis,
  logger,
} from '@comms/core';
import { loadMatrixConnection } from './matrix.js';

const log = logger.child({ module: 'matrix-sync' });

/**
 * Bridged networks arrive by long-polling Matrix `/sync`, not by webhook.
 *
 * Each Matrix connection gets one loop, and exactly one: a Redis lease makes
 * sure that with several worker replicas only one of them is syncing a given
 * account, and another replica takes over within a lease period if that one
 * dies. Connections are discovered by `tick()`, which the worker calls every
 * few seconds; an install with no Matrix connection never starts a loop.
 */

const LEASE_MS = 90_000;
const POLL_MS = 25_000;
/** Event types worth handing to the ingest queue. Everything else is skipped. */
const INGESTED_TYPES = new Set([
  'm.room.message',
  'm.sticker',
  'm.reaction',
  'm.room.redaction',
  'm.room.encrypted',
  'com.beeper.message_send_status',
]);
/** State changes that mean our cached view of a room is stale. */
const META_TYPES = new Set([
  'm.bridge',
  'uk.half-shot.bridge',
  'm.room.name',
  'm.room.encryption',
  'com.beeper.room_type',
]);

const RENEW_LUA = `if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('pexpire', KEYS[1], ARGV[2]) else return 0 end`;
const RELEASE_LUA = `if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end`;

const leaseKey = (id: string) => `comms:matrix:lease:${id}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class MatrixSyncSupervisor {
  private readonly loops = new Map<string, { stop: () => void; done: Promise<void> }>();
  private stopped = false;

  /** Start loops for new Matrix connections; stop loops for removed ones. */
  async tick(): Promise<void> {
    if (this.stopped) return;
    const rows = await getDb()
      .select({ id: channelConnections.id })
      .from(channelConnections)
      .where(eq(channelConnections.provider, 'matrix'));
    const ids = new Set(rows.map((r) => r.id));

    for (const [id, loop] of this.loops) {
      if (!ids.has(id)) loop.stop();
    }
    for (const id of ids) {
      if (this.loops.has(id)) continue;
      const token = `${process.pid}-${Date.now()}-${Math.random()}`;
      const got = await getRedis().set(leaseKey(id), token, 'PX', LEASE_MS, 'NX');
      if (!got) continue; // another replica owns it
      this.start(id, token);
    }
  }

  private start(connectionId: string, token: string) {
    let stopped = false;
    const stop = () => {
      stopped = true;
    };
    const done = runLoop(connectionId, token, () => stopped || this.stopped)
      .catch((err) => log.error({ connectionId, err: (err as Error).message }, 'sync loop crashed'))
      .finally(async () => {
        this.loops.delete(connectionId);
        await getRedis()
          .eval(RELEASE_LUA, 1, leaseKey(connectionId), token)
          .catch(() => {});
      });
    this.loops.set(connectionId, { stop, done });
    log.info({ connectionId }, 'matrix sync loop started');
  }

  async stopAll(): Promise<void> {
    this.stopped = true;
    for (const loop of this.loops.values()) loop.stop();
    // A loop may be mid long-poll; don't hold shutdown hostage to it. The
    // lease simply expires and another replica picks the account up.
    await Promise.race([
      Promise.allSettled([...this.loops.values()].map((l) => l.done)),
      sleep(5_000),
    ]);
  }
}

async function runLoop(connectionId: string, token: string, isStopped: () => boolean) {
  const redis = getRedis();
  const rooms = new Map<string, RoomMeta>();
  let backoff = 5_000;

  while (!isStopped()) {
    const renewed = await redis.eval(RENEW_LUA, 1, leaseKey(connectionId), token, String(LEASE_MS));
    if (!renewed) {
      log.warn({ connectionId }, 'lost matrix sync lease; stopping loop');
      return;
    }

    let conn: Awaited<ReturnType<typeof loadMatrixConnection>> | null = null;
    try {
      conn = await loadMatrixConnection(connectionId);
      const { connection, client, userId } = conn;
      const res = await client.sync({
        since: connection.syncCursor ?? undefined,
        // The first sync returns immediately with recent history; after that, long-poll.
        timeoutMs: connection.syncCursor ? POLL_MS : 0,
        filter: SYNC_FILTER,
      });
      if (isStopped()) return;

      await handleSync(connection, client, userId, res, rooms);

      const recovered = connection.status !== 'connected';
      await getDb()
        .update(channelConnections)
        .set({
          syncCursor: res.next_batch,
          lastSyncedAt: new Date(),
          lastHeartbeatAt: new Date(),
          status: 'connected',
          ...(connection.status === 'error' ? { lastError: null } : {}),
        })
        .where(eq(channelConnections.id, connectionId));
      if (recovered) {
        await publishEvent({ type: 'connection.status', connectionId, status: 'connected' });
      }
      backoff = 5_000;
    } catch (err) {
      if (isStopped()) return;
      const message = describeMatrixError(err, conn?.connection.serverUrl);
      log.warn({ connectionId, err: (err as Error).message }, 'matrix sync failed');
      await getDb()
        .update(channelConnections)
        .set({ status: 'error', lastError: message })
        .where(eq(channelConnections.id, connectionId))
        .catch(() => {});
      await publishEvent({ type: 'connection.status', connectionId, status: 'error' }).catch(
        () => {},
      );
      // A revoked token won't fix itself; don't hammer the server about it.
      const authFailure = err instanceof MatrixError && (err.status === 401 || err.status === 403);
      await sleep(authFailure ? 5 * 60_000 : backoff);
      backoff = Math.min(backoff * 2, 2 * 60_000);
    }
  }
}

type Connection = typeof channelConnections.$inferSelect;

async function handleSync(
  connection: Connection,
  client: MatrixClient,
  userId: string,
  res: MatrixSyncResponse,
  rooms: Map<string, RoomMeta>,
) {
  // New chats: bridges invite the account into a fresh room per chat.
  if (connection.settings?.autoJoinInvites !== false) {
    for (const roomId of Object.keys(res.rooms?.invite ?? {})) {
      await client
        .joinRoom(roomId)
        .catch((err) =>
          log.debug({ roomId, err: (err as Error).message }, 'could not join invited room'),
        );
    }
  }

  const enabled = new Set<string>(enabledNetworksOf(connection.settings));
  const detected = new Set<string>(connection.capabilities?.detectedNetworks ?? []);
  const detectedBefore = detected.size;

  for (const [roomId, room] of Object.entries(res.rooms?.join ?? {})) {
    const timeline = room.timeline?.events ?? [];
    const stateChanges: MatrixEvent[] = [
      ...(room.state?.events ?? []),
      ...timeline.filter((e) => e.state_key !== undefined),
    ];

    let meta = rooms.get(roomId);
    const stale = !meta || stateChanges.some((e) => META_TYPES.has(e.type));
    if (stale) {
      try {
        meta = roomMetaFromState(await client.roomState(roomId), userId);
        rooms.set(roomId, meta);
      } catch (err) {
        log.debug({ roomId, err: (err as Error).message }, 'could not read room state');
        continue;
      }
    } else if (meta) {
      // Cheap path: keep display names current without refetching state.
      for (const e of stateChanges) {
        if (e.type !== 'm.room.member' || !e.state_key || e.state_key === userId) continue;
        if (e.state_key === meta.bridgebot) continue;
        if (e.content?.membership === 'join') {
          meta.members[e.state_key] = cleanDisplayName(e.content?.displayname as string);
        } else if (e.content?.membership === 'leave' || e.content?.membership === 'ban') {
          delete meta.members[e.state_key];
        }
      }
    }
    if (!meta?.network) continue; // not a bridged chat (management room, plain Matrix room)
    detected.add(meta.network);
    if (!enabled.has(meta.network)) continue; // network is switched off

    const events = timeline.filter((e) => INGESTED_TYPES.has(e.type));
    if (!events.length) continue;

    await enqueueInbound({
      connectionId: connection.id,
      type: MATRIX_ROOM_BATCH,
      data: { roomId, meta, events },
      receivedAt: Date.now(),
    });
  }

  if (detected.size !== detectedBefore) {
    await getDb()
      .update(channelConnections)
      .set({
        capabilities: {
          ...connection.capabilities,
          userId,
          detectedNetworks: [...detected].sort(),
        },
      })
      .where(eq(channelConnections.id, connection.id));
  }
}
