import type { MatrixEvent } from './client.js';
import { networkFromProtocol, type BridgedNetworkId } from '../channels/networks.js';

/**
 * Pure translation between Matrix events (as the mautrix bridges emit them)
 * and the shapes Comms stores. Kept free of I/O so it can be unit tested
 * against captured payloads.
 */

export interface BridgeInfo {
  network: BridgedNetworkId | null;
  protocolId: string | null;
  bridgebot: string | null;
}

/** Read the bridge a room belongs to from its `m.bridge` state (MSC2346). */
export function bridgeInfoFromState(events: MatrixEvent[]): BridgeInfo | null {
  const ev = events.find(
    (e) => (e.type === 'm.bridge' || e.type === 'uk.half-shot.bridge') && e.content,
  );
  if (!ev?.content) return null;
  const protocol = ev.content.protocol as { id?: string } | undefined;
  const protocolId = typeof protocol?.id === 'string' ? protocol.id : null;
  return {
    network: networkFromProtocol(protocolId),
    protocolId,
    bridgebot: typeof ev.content.bridgebot === 'string' ? ev.content.bridgebot : null,
  };
}

export interface RoomMeta {
  network: BridgedNetworkId | null;
  protocolId: string | null;
  bridgebot: string | null;
  name: string | null;
  encrypted: boolean;
  isGroup: boolean;
  /** Joined members other than us and the bridge bot, with display names. */
  members: Record<string, string | null>;
}

/** Strip the "(WA)" / "(Signal)" suffix bridges append to ghost display names. */
export function cleanDisplayName(name: string | null | undefined): string | null {
  const trimmed = (name ?? '').trim();
  if (!trimmed) return null;
  return (
    trimmed
      .replace(
        /\s+\((WA|WhatsApp|Signal|Telegram|TG|Instagram|IG|Messenger|Facebook|FB|SMS|RCS|Google Messages|LinkedIn|Discord|Slack|Twitter|X)\)$/i,
        '',
      )
      .trim() || null
  );
}

/**
 * Everything Comms needs to know about a room, from its full state.
 *
 * "Is this a group?" has no single source of truth across bridges, so the
 * checks run from most to least authoritative: Beeper's explicit room type,
 * then the `is_direct` flag on our own membership, then a head count.
 */
export function roomMetaFromState(events: MatrixEvent[], ownUserId: string): RoomMeta {
  const bridge = bridgeInfoFromState(events);
  const nameEv = events.find((e) => e.type === 'm.room.name');
  const name =
    typeof nameEv?.content?.name === 'string' ? nameEv.content.name.trim() || null : null;
  const encrypted = events.some((e) => e.type === 'm.room.encryption');

  const members: Record<string, string | null> = {};
  let ownIsDirect: boolean | undefined;
  for (const e of events) {
    if (e.type !== 'm.room.member' || !e.state_key) continue;
    const membership = e.content?.membership;
    if (e.state_key === ownUserId) {
      if (typeof e.content?.is_direct === 'boolean') ownIsDirect = e.content.is_direct;
      continue;
    }
    if (e.state_key === bridge?.bridgebot) continue;
    if (membership !== 'join' && membership !== 'invite') continue;
    members[e.state_key] = cleanDisplayName(e.content?.displayname as string | undefined);
  }

  const roomType = events.find((e) => e.type === 'com.beeper.room_type')?.content?.type;
  let isGroup: boolean;
  if (typeof roomType === 'string') {
    isGroup = roomType !== 'dm';
  } else if (ownIsDirect !== undefined) {
    isGroup = !ownIsDirect;
  } else {
    const count = Object.keys(members).length;
    isGroup = count > 2 || (count === 2 && Boolean(name) && !Object.values(members).includes(name));
  }

  return {
    network: bridge?.network ?? null,
    protocolId: bridge?.protocolId ?? null,
    bridgebot: bridge?.bridgebot ?? null,
    name,
    encrypted,
    isGroup,
    members,
  };
}

/**
 * A stable, human-meaningful address for a bridge ghost user.
 *
 * WhatsApp ghosts carry the phone number (`@whatsapp_15551234567:server`), so
 * those become a real phone identity and merge with the same person's
 * iMessage contact. Everyone else gets a namespaced handle like
 * `signal:3f2a…` — always prefixed, so a UUID full of digits is never
 * mistaken for a phone number.
 */
export function ghostAddress(userId: string, network: BridgedNetworkId | null): string {
  const m = /^@([a-z0-9.=_-]+?)_(.+):[^:]+$/i.exec(userId);
  const prefix = network ?? 'matrix';
  if (!m) return `matrix:${userId.replace(/^@/, '')}`;
  const id = m[2]!;
  if ((network === 'whatsapp' || network === 'sms') && /^\+?\d{6,15}$/.test(id)) {
    return id.startsWith('+') ? id : `+${id}`;
  }
  return `${prefix}:${id}`;
}

/** iMessage-style names for the reactions the inbox already knows how to draw. */
const REACTION_NAMES: Record<string, string> = {
  '❤️': 'love',
  '❤': 'love',
  '♥️': 'love',
  '👍': 'like',
  '👍️': 'like',
  '👎': 'dislike',
  '👎️': 'dislike',
  '😂': 'laugh',
  '‼️': 'emphasize',
  '‼': 'emphasize',
  '❓': 'question',
  '?': 'question',
};

export function reactionName(key: string): string {
  return REACTION_NAMES[key] ?? REACTION_NAMES[key.replace(/️/g, '')] ?? key;
}

/** Inverse of {@link reactionName}, for sending. */
export function reactionKey(name: string): string {
  const found = Object.entries(REACTION_NAMES).find(([, v]) => v === name);
  return found ? found[0] : name;
}

/**
 * Remove the legacy reply fallback (`> <@user> quoted text` + blank line)
 * that older clients and bridges prepend to replies.
 */
export function stripReplyFallback(body: string): string {
  if (!body.startsWith('> ')) return body;
  const lines = body.split('\n');
  let i = 0;
  while (i < lines.length && lines[i]!.startsWith('>')) i++;
  if (i < lines.length && lines[i] === '') i++;
  return lines.slice(i).join('\n');
}

export interface NormalizedAttachment {
  mxc: string;
  fileName: string | null;
  mimeType: string | null;
  size: number | null;
  width: number | null;
  height: number | null;
  isVoice: boolean;
}

export type NormalizedEvent =
  | {
      kind: 'message';
      eventId: string;
      sender: string;
      fromMe: boolean;
      /** Set when the bridge bot itself speaks (errors, status notices). */
      fromBridge: boolean;
      txnId: string | null;
      text: string | null;
      sentAt: Date;
      replyTo: string | null;
      attachment: NormalizedAttachment | null;
    }
  | { kind: 'edit'; targetId: string; text: string; editedAt: Date }
  | {
      kind: 'reaction';
      eventId: string;
      targetId: string;
      reaction: string;
      sender: string;
      fromMe: boolean;
      sentAt: Date;
    }
  | { kind: 'redaction'; targetId: string }
  | { kind: 'send_status'; targetId: string; ok: boolean; reason: string | null }
  | { kind: 'encrypted' };

const MEDIA_TYPES = new Set(['m.image', 'm.file', 'm.audio', 'm.video', 'm.sticker']);

export function normalizeEvent(
  ev: MatrixEvent,
  ctx: { ownUserId: string; bridgebot?: string | null },
): NormalizedEvent | null {
  const content = (ev.content ?? {}) as Record<string, unknown>;
  const sentAt = new Date(ev.origin_server_ts ?? Date.now());
  const fromMe = ev.sender === ctx.ownUserId;

  if (ev.type === 'm.room.encrypted') return { kind: 'encrypted' };

  if (ev.type === 'm.room.redaction') {
    const target = (ev.redacts ?? content.redacts) as string | undefined;
    return target ? { kind: 'redaction', targetId: target } : null;
  }

  if (ev.type === 'com.beeper.message_send_status') {
    const rel = content['m.relates_to'] as { event_id?: string } | undefined;
    if (!rel?.event_id) return null;
    const status = String(content.status ?? '').toUpperCase();
    if (status === 'PENDING') return null;
    return {
      kind: 'send_status',
      targetId: rel.event_id,
      ok: status === 'SUCCESS',
      reason:
        (content.message as string | undefined) ?? (content.reason as string | undefined) ?? null,
    };
  }

  if (ev.type === 'm.reaction') {
    const rel = content['m.relates_to'] as
      | { rel_type?: string; event_id?: string; key?: string }
      | undefined;
    if (rel?.rel_type !== 'm.annotation' || !rel.event_id || !rel.key || !ev.event_id) return null;
    return {
      kind: 'reaction',
      eventId: ev.event_id,
      targetId: rel.event_id,
      reaction: reactionName(rel.key),
      sender: ev.sender ?? '',
      fromMe,
      sentAt,
    };
  }

  if (ev.type !== 'm.room.message' && ev.type !== 'm.sticker') return null;
  if (!ev.event_id || !ev.sender) return null;

  const relates = content['m.relates_to'] as
    | { rel_type?: string; event_id?: string; 'm.in_reply_to'?: { event_id?: string } }
    | undefined;

  if (relates?.rel_type === 'm.replace' && relates.event_id) {
    const next = (content['m.new_content'] ?? {}) as { body?: string };
    return {
      kind: 'edit',
      targetId: relates.event_id,
      text:
        typeof next.body === 'string' ? next.body : String(content.body ?? '').replace(/^\* /, ''),
      editedAt: sentAt,
    };
  }

  const msgtype = ev.type === 'm.sticker' ? 'm.sticker' : String(content.msgtype ?? 'm.text');
  const rawBody = typeof content.body === 'string' ? content.body : '';
  let text: string | null = stripReplyFallback(rawBody);
  let attachment: NormalizedAttachment | null = null;

  if (MEDIA_TYPES.has(msgtype)) {
    const info = (content.info ?? {}) as {
      mimetype?: string;
      size?: number;
      w?: number;
      h?: number;
    };
    // `content.file` means the media itself is encrypted — not readable here.
    const mxc = typeof content.url === 'string' ? content.url : null;
    const fileName = (typeof content.filename === 'string' && content.filename) || rawBody || null;
    if (mxc) {
      attachment = {
        mxc,
        fileName,
        mimeType: info.mimetype ?? null,
        size: typeof info.size === 'number' ? info.size : null,
        width: typeof info.w === 'number' ? info.w : null,
        height: typeof info.h === 'number' ? info.h : null,
        isVoice:
          msgtype === 'm.audio' && ('org.matrix.msc3245.voice' in content || 'voice' in content),
      };
    }
    // With a separate `filename`, `body` is a caption; otherwise it's just the file name.
    text =
      typeof content.filename === 'string' && rawBody && rawBody !== content.filename
        ? rawBody
        : null;
    if (!attachment && !text) text = '📎 Attachment (encrypted media can’t be shown)';
  } else if (msgtype === 'm.emote') {
    text = `* ${text}`;
  } else if (msgtype === 'm.location') {
    text = `📍 ${rawBody || 'Location'}${typeof content.geo_uri === 'string' ? ` (${content.geo_uri})` : ''}`;
  }

  return {
    kind: 'message',
    eventId: ev.event_id,
    sender: ev.sender,
    fromMe,
    fromBridge: Boolean(ctx.bridgebot && ev.sender === ctx.bridgebot),
    txnId: ev.unsigned?.transaction_id ?? null,
    text: text || null,
    sentAt,
    replyTo: relates?.['m.in_reply_to']?.event_id ?? null,
    attachment,
  };
}

/** Matrix msgtype for an outgoing file. */
export function msgtypeForMime(
  mime: string | null | undefined,
): 'm.image' | 'm.video' | 'm.audio' | 'm.file' {
  const m = (mime ?? '').toLowerCase();
  if (m.startsWith('image/')) return 'm.image';
  if (m.startsWith('video/')) return 'm.video';
  if (m.startsWith('audio/')) return 'm.audio';
  return 'm.file';
}

/** A filter that keeps /sync to what Comms reads: room messages and state. */
export const SYNC_FILTER = {
  presence: { types: [] as string[] },
  account_data: { types: [] as string[] },
  room: {
    ephemeral: { types: [] as string[] },
    account_data: { types: [] as string[] },
    state: { lazy_load_members: true },
    timeline: { limit: 30 },
  },
};

/** Inbound job `type` for a batch of events from one bridged room. */
export const MATRIX_ROOM_BATCH = 'matrix.room';

/**
 * One room's new events from one `/sync`, handed to the inbound queue as a
 * unit so they are ingested in order (an edit must not overtake its
 * original, a reaction its target).
 */
export interface MatrixRoomBatch {
  roomId: string;
  meta: RoomMeta;
  events: MatrixEvent[];
}
