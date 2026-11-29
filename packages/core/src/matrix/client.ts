/**
 * A small Matrix client-server API client — just what Comms needs to read
 * and write bridged chats. No SDK: the surface is a dozen endpoints, and the
 * official SDKs pull in a crypto stack we don't use (see "encryption" in
 * docs/channels.md).
 */

export class MatrixError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly errcode?: string,
  ) {
    super(message);
    this.name = 'MatrixError';
  }
}

export interface MatrixClientOptions {
  homeserverUrl: string;
  accessToken: string;
  timeoutMs?: number;
}

export interface MatrixEvent {
  type: string;
  event_id?: string;
  sender?: string;
  state_key?: string;
  origin_server_ts?: number;
  content?: Record<string, unknown>;
  redacts?: string;
  unsigned?: { transaction_id?: string; [k: string]: unknown };
}

export interface MatrixJoinedRoom {
  state?: { events?: MatrixEvent[] };
  timeline?: { events?: MatrixEvent[]; limited?: boolean; prev_batch?: string };
  summary?: {
    'm.joined_member_count'?: number;
    'm.invited_member_count'?: number;
    'm.heroes'?: string[];
  };
}

export interface MatrixSyncResponse {
  next_batch: string;
  rooms?: {
    join?: Record<string, MatrixJoinedRoom>;
    invite?: Record<string, { invite_state?: { events?: MatrixEvent[] } }>;
    leave?: Record<string, unknown>;
  };
}

/** Normalise whatever the admin pasted into a homeserver base URL. */
export function normalizeHomeserverUrl(input: string): string {
  let url = input.trim();
  if (!url) return url;
  if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
  return url.replace(/\/+$/, '').replace(/\/_matrix.*$/, '');
}

/** Split an `mxc://server/mediaId` URI. */
export function parseMxc(uri: string): { server: string; mediaId: string } | null {
  const m = /^mxc:\/\/([^/]+)\/([^/?#]+)/.exec(uri ?? '');
  return m ? { server: m[1]!, mediaId: m[2]! } : null;
}

export class MatrixClient {
  readonly homeserverUrl: string;
  private readonly accessToken: string;
  private readonly timeoutMs: number;

  constructor(opts: MatrixClientOptions) {
    this.homeserverUrl = normalizeHomeserverUrl(opts.homeserverUrl);
    this.accessToken = opts.accessToken;
    this.timeoutMs = opts.timeoutMs ?? 20_000;
  }

  /** Exchange a username + password for an access token. */
  static async login(input: {
    homeserverUrl: string;
    username: string;
    password: string;
    deviceName?: string;
  }): Promise<{ accessToken: string; userId: string; deviceId?: string }> {
    const base = normalizeHomeserverUrl(input.homeserverUrl);
    const user = input.username.trim();
    const res = await fetch(`${base}/_matrix/client/v3/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        type: 'm.login.password',
        identifier: { type: 'm.id.user', user },
        password: input.password,
        initial_device_display_name: input.deviceName ?? 'Comms',
      }),
      signal: AbortSignal.timeout(20_000),
    });
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      throw new MatrixError(
        String(body.error ?? `Login failed (${res.status})`),
        res.status,
        body.errcode as string | undefined,
      );
    }
    return {
      accessToken: String(body.access_token),
      userId: String(body.user_id),
      deviceId: body.device_id ? String(body.device_id) : undefined,
    };
  }

  private async request<T>(
    method: string,
    path: string,
    opts: {
      query?: Record<string, string | number | undefined>;
      body?: unknown;
      raw?: BodyInit;
      contentType?: string;
      timeoutMs?: number;
    } = {},
  ): Promise<T> {
    const url = new URL(`${this.homeserverUrl}${path}`);
    for (const [k, v] of Object.entries(opts.query ?? {})) {
      if (v !== undefined) url.searchParams.set(k, String(v));
    }
    const headers: Record<string, string> = { authorization: `Bearer ${this.accessToken}` };
    let body: BodyInit | undefined;
    if (opts.raw !== undefined) {
      body = opts.raw;
      headers['content-type'] = opts.contentType ?? 'application/octet-stream';
    } else if (opts.body !== undefined) {
      body = JSON.stringify(opts.body);
      headers['content-type'] = 'application/json';
    }
    const res = await fetch(url, {
      method,
      headers,
      body,
      signal: AbortSignal.timeout(opts.timeoutMs ?? this.timeoutMs),
    });
    const text = await res.text();
    let json: unknown = undefined;
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      json = undefined;
    }
    if (!res.ok) {
      const err = (json ?? {}) as { error?: string; errcode?: string };
      throw new MatrixError(
        err.error ?? `Matrix request failed (${res.status})`,
        res.status,
        err.errcode,
      );
    }
    return json as T;
  }

  whoami(): Promise<{ user_id: string; device_id?: string }> {
    return this.request('GET', '/_matrix/client/v3/account/whoami');
  }

  /**
   * Long-poll for new events. `timeoutMs` is how long the server may hold the
   * request open; the HTTP timeout is set comfortably above it.
   */
  sync(opts: {
    since?: string;
    timeoutMs?: number;
    filter?: unknown;
  }): Promise<MatrixSyncResponse> {
    const timeout = opts.timeoutMs ?? 25_000;
    return this.request('GET', '/_matrix/client/v3/sync', {
      query: {
        since: opts.since,
        timeout,
        filter: opts.filter ? JSON.stringify(opts.filter) : undefined,
      },
      timeoutMs: timeout + 15_000,
    });
  }

  roomState(roomId: string): Promise<MatrixEvent[]> {
    return this.request('GET', `/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/state`);
  }

  joinRoom(roomId: string): Promise<{ room_id: string }> {
    return this.request('POST', `/_matrix/client/v3/join/${encodeURIComponent(roomId)}`, {
      body: {},
    });
  }

  sendEvent(
    roomId: string,
    eventType: string,
    content: Record<string, unknown>,
    txnId: string,
  ): Promise<{ event_id: string }> {
    return this.request(
      'PUT',
      `/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/send/${encodeURIComponent(
        eventType,
      )}/${encodeURIComponent(txnId)}`,
      { body: content },
    );
  }

  redact(roomId: string, eventId: string, txnId: string): Promise<{ event_id: string }> {
    return this.request(
      'PUT',
      `/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/redact/${encodeURIComponent(
        eventId,
      )}/${encodeURIComponent(txnId)}`,
      { body: {} },
    );
  }

  setTyping(roomId: string, userId: string, typing: boolean): Promise<unknown> {
    return this.request(
      'PUT',
      `/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/typing/${encodeURIComponent(userId)}`,
      { body: typing ? { typing: true, timeout: 15_000 } : { typing: false } },
    );
  }

  markRead(roomId: string, eventId: string): Promise<unknown> {
    return this.request(
      'POST',
      `/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/read_markers`,
      { body: { 'm.fully_read': eventId, 'm.read': eventId } },
    );
  }

  async upload(bytes: Uint8Array, fileName: string, contentType: string): Promise<string> {
    const res = await this.request<{ content_uri: string }>('POST', '/_matrix/media/v3/upload', {
      query: { filename: fileName },
      raw: bytes as unknown as BodyInit,
      contentType,
      timeoutMs: this.timeoutMs * 3,
    });
    return res.content_uri;
  }

  /**
   * Download media by `mxc://` URI. Tries the authenticated endpoint (Matrix
   * 1.11+, required by current Synapse and Beeper) and falls back to the
   * legacy unauthenticated one for older servers.
   */
  async download(mxc: string): Promise<{ bytes: Uint8Array; contentType: string | null }> {
    const parsed = parseMxc(mxc);
    if (!parsed) throw new MatrixError(`Not an mxc URI: ${mxc}`);
    const tail = `${encodeURIComponent(parsed.server)}/${encodeURIComponent(parsed.mediaId)}`;
    const attempts = [
      `${this.homeserverUrl}/_matrix/client/v1/media/download/${tail}`,
      `${this.homeserverUrl}/_matrix/media/v3/download/${tail}`,
    ];
    let lastErr: unknown;
    for (const url of attempts) {
      try {
        const res = await fetch(url, {
          headers: { authorization: `Bearer ${this.accessToken}` },
          signal: AbortSignal.timeout(this.timeoutMs * 3),
        });
        if (!res.ok) {
          lastErr = new MatrixError(`Media download failed (${res.status})`, res.status);
          continue;
        }
        return {
          bytes: new Uint8Array(await res.arrayBuffer()),
          contentType: res.headers.get('content-type'),
        };
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr instanceof Error ? lastErr : new MatrixError('Media download failed');
  }
}

/** Translate a Matrix failure into something an admin can act on. */
export function describeMatrixError(err: unknown, homeserverUrl?: string): string {
  if (err instanceof MatrixError) {
    if (err.errcode === 'M_UNKNOWN_TOKEN' || err.status === 401) {
      return 'The access token was rejected. Sign in again or paste a fresh token.';
    }
    if (err.errcode === 'M_FORBIDDEN' || err.status === 403) {
      return `The server refused the request: ${err.message}`;
    }
    if (err.status === 404) {
      return `${homeserverUrl ?? 'That address'} doesn't look like a Matrix homeserver. Check the URL.`;
    }
    return err.message;
  }
  const e = err as Error & { cause?: { code?: string } };
  if (e?.name === 'TimeoutError' || e?.name === 'AbortError') {
    return `${homeserverUrl ?? 'The homeserver'} didn't answer in time.`;
  }
  const code = e?.cause?.code;
  if (code === 'ENOTFOUND')
    return `Couldn't find ${homeserverUrl ?? 'the homeserver'}. Check the URL.`;
  if (code === 'ECONNREFUSED')
    return `${homeserverUrl ?? 'The homeserver'} refused the connection.`;
  return e?.message ?? 'Unknown error talking to the homeserver.';
}
