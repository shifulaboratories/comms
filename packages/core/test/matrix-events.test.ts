import { describe, it, expect } from 'vitest';
import {
  bridgeInfoFromState,
  roomMetaFromState,
  ghostAddress,
  cleanDisplayName,
  normalizeEvent,
  reactionName,
  reactionKey,
  stripReplyFallback,
  msgtypeForMime,
} from '../src/matrix/events.js';
import { normalizeHomeserverUrl, parseMxc } from '../src/matrix/client.js';
import { networkFromProtocol, enabledNetworksOf, channelLabel } from '../src/channels/networks.js';
import { normalizeAddress } from '../src/bluebubbles/helpers.js';

const ME = '@comms:example.com';
const BOT = '@whatsappbot:example.com';

const bridge = (protocolId: string) => ({
  type: 'm.bridge',
  state_key: 'x',
  content: { bridgebot: BOT, protocol: { id: protocolId, displayname: protocolId } },
});
const member = (userId: string, displayname: string, extra: Record<string, unknown> = {}) => ({
  type: 'm.room.member',
  state_key: userId,
  content: { membership: 'join', displayname, ...extra },
});

describe('networkFromProtocol', () => {
  it('maps the mautrix protocol ids, including Go rewrites', () => {
    expect(networkFromProtocol('whatsapp')).toBe('whatsapp');
    expect(networkFromProtocol('signalgo')).toBe('signal');
    expect(networkFromProtocol('gmessages')).toBe('sms');
    expect(networkFromProtocol('instagram')).toBe('instagram');
    expect(networkFromProtocol('facebook')).toBe('messenger');
    expect(networkFromProtocol('telegram')).toBe('telegram');
    expect(networkFromProtocol('discordgo')).toBe('discord');
  });
  it('returns null for unknown or missing ids', () => {
    expect(networkFromProtocol('irc')).toBeNull();
    expect(networkFromProtocol(undefined)).toBeNull();
  });
});

describe('enabledNetworksOf', () => {
  it('is empty by default — nothing is on until an admin opts in', () => {
    expect(enabledNetworksOf(undefined)).toEqual([]);
    expect(enabledNetworksOf({})).toEqual([]);
  });
  it('drops values that are not known networks', () => {
    expect(enabledNetworksOf({ enabledNetworks: ['whatsapp', 'bogus', 'signal'] })).toEqual([
      'whatsapp',
      'signal',
    ]);
  });
  it('labels channels', () => {
    expect(channelLabel('imessage')).toBe('iMessage');
    expect(channelLabel('whatsapp')).toBe('WhatsApp');
  });
});

describe('room metadata', () => {
  it('reads the bridge from m.bridge state', () => {
    expect(bridgeInfoFromState([bridge('whatsapp')])).toEqual({
      network: 'whatsapp',
      protocolId: 'whatsapp',
      bridgebot: BOT,
    });
    expect(bridgeInfoFromState([])).toBeNull();
  });

  it('treats a single other member as a DM and ignores us and the bridge bot', () => {
    const meta = roomMetaFromState(
      [
        bridge('whatsapp'),
        member(ME, 'Comms'),
        member(BOT, 'WhatsApp bridge bot'),
        member('@whatsapp_15551234567:example.com', 'Alice (WA)'),
      ],
      ME,
    );
    expect(meta.isGroup).toBe(false);
    expect(meta.members).toEqual({ '@whatsapp_15551234567:example.com': 'Alice' });
    expect(meta.network).toBe('whatsapp');
  });

  it('detects groups by head count, and honours explicit room types', () => {
    const three = [
      member('@whatsapp_1:example.com', 'A'),
      member('@whatsapp_2:example.com', 'B'),
      member('@whatsapp_3:example.com', 'C'),
    ];
    expect(roomMetaFromState([bridge('whatsapp'), ...three], ME).isGroup).toBe(true);
    expect(
      roomMetaFromState(
        [
          bridge('whatsapp'),
          { type: 'com.beeper.room_type', state_key: '', content: { type: 'dm' } },
          ...three,
        ],
        ME,
      ).isGroup,
    ).toBe(false);
    expect(
      roomMetaFromState([bridge('signal'), member(ME, 'me', { is_direct: true }), ...three], ME)
        .isGroup,
    ).toBe(false);
  });

  it('flags encrypted rooms', () => {
    const meta = roomMetaFromState(
      [bridge('signal'), { type: 'm.room.encryption', state_key: '', content: {} }],
      ME,
    );
    expect(meta.encrypted).toBe(true);
  });
});

describe('ghostAddress', () => {
  it('turns WhatsApp ghosts into phone numbers so they merge with iMessage contacts', () => {
    expect(ghostAddress('@whatsapp_15551234567:beeper.local', 'whatsapp')).toBe('+15551234567');
  });
  it('namespaces everything else, so numeric ids are never read as phones', () => {
    const addr = ghostAddress('@signal_3f2a9c10-1234-5678-9abc-def012345678:example.com', 'signal');
    expect(addr).toBe('signal:3f2a9c10-1234-5678-9abc-def012345678');
    expect(normalizeAddress(addr).kind).toBe('handle');
    expect(
      normalizeAddress(ghostAddress('@instagram_17841400000000000:x.y', 'instagram')).kind,
    ).toBe('handle');
    expect(normalizeAddress(ghostAddress('@whatsapp_lid-123456789:x.y', 'whatsapp')).kind).toBe(
      'handle',
    );
  });
  it('still normalizes plain phones and emails as before', () => {
    expect(normalizeAddress('+1 (555) 123-4567').kind).toBe('phone');
    expect(normalizeAddress('a@b.com').kind).toBe('email');
  });
  it('falls back to the Matrix id for non-ghost users', () => {
    expect(ghostAddress('@alice:example.com', 'telegram')).toBe('matrix:alice:example.com');
  });
});

describe('normalizeEvent', () => {
  const ctx = { ownUserId: ME, bridgebot: BOT };
  const base = {
    type: 'm.room.message',
    event_id: '$ev1',
    sender: '@whatsapp_1555:example.com',
    origin_server_ts: 1_700_000_000_000,
  };

  it('normalizes a text message', () => {
    const n = normalizeEvent({ ...base, content: { msgtype: 'm.text', body: 'hello' } }, ctx);
    expect(n).toMatchObject({ kind: 'message', text: 'hello', fromMe: false, fromBridge: false });
  });

  it('recognises our own echo by transaction id', () => {
    const n = normalizeEvent(
      {
        ...base,
        sender: ME,
        unsigned: { transaction_id: 'temp-1' },
        content: { msgtype: 'm.text', body: 'hi' },
      },
      ctx,
    );
    expect(n).toMatchObject({ kind: 'message', fromMe: true, txnId: 'temp-1' });
  });

  it('strips the legacy reply fallback and keeps the reply target', () => {
    const n = normalizeEvent(
      {
        ...base,
        content: {
          msgtype: 'm.text',
          body: '> <@x:y> original\n> more\n\nthe reply',
          'm.relates_to': { 'm.in_reply_to': { event_id: '$orig' } },
        },
      },
      ctx,
    );
    expect(n).toMatchObject({ kind: 'message', text: 'the reply', replyTo: '$orig' });
  });

  it('normalizes media, with and without a caption', () => {
    const img = normalizeEvent(
      {
        ...base,
        content: {
          msgtype: 'm.image',
          body: 'photo.jpg',
          url: 'mxc://s/abc',
          info: { mimetype: 'image/jpeg', w: 10, h: 20 },
        },
      },
      ctx,
    );
    expect(img).toMatchObject({
      kind: 'message',
      text: null,
      attachment: {
        mxc: 'mxc://s/abc',
        fileName: 'photo.jpg',
        mimeType: 'image/jpeg',
        width: 10,
        height: 20,
      },
    });
    const captioned = normalizeEvent(
      {
        ...base,
        content: { msgtype: 'm.image', body: 'look!', filename: 'p.jpg', url: 'mxc://s/abc' },
      },
      ctx,
    );
    expect(captioned).toMatchObject({ text: 'look!', attachment: { fileName: 'p.jpg' } });
    const voice = normalizeEvent(
      {
        ...base,
        content: {
          msgtype: 'm.audio',
          body: 'v.ogg',
          url: 'mxc://s/v',
          'org.matrix.msc3245.voice': {},
        },
      },
      ctx,
    );
    expect(voice).toMatchObject({ attachment: { isVoice: true } });
  });

  it('normalizes edits, reactions, redactions and send failures', () => {
    expect(
      normalizeEvent(
        {
          ...base,
          content: {
            body: '* fixed',
            'm.new_content': { body: 'fixed' },
            'm.relates_to': { rel_type: 'm.replace', event_id: '$orig' },
          },
        },
        ctx,
      ),
    ).toMatchObject({ kind: 'edit', targetId: '$orig', text: 'fixed' });

    expect(
      normalizeEvent(
        {
          type: 'm.reaction',
          event_id: '$r',
          sender: base.sender,
          content: { 'm.relates_to': { rel_type: 'm.annotation', event_id: '$orig', key: '👍' } },
        },
        ctx,
      ),
    ).toMatchObject({ kind: 'reaction', targetId: '$orig', reaction: 'like' });

    expect(
      normalizeEvent({ type: 'm.room.redaction', redacts: '$orig', event_id: '$x' }, ctx),
    ).toEqual({
      kind: 'redaction',
      targetId: '$orig',
    });

    expect(
      normalizeEvent(
        {
          type: 'com.beeper.message_send_status',
          event_id: '$s',
          sender: BOT,
          content: {
            status: 'FAIL',
            message: 'Not on WhatsApp',
            'm.relates_to': { event_id: '$mine' },
          },
        },
        ctx,
      ),
    ).toEqual({ kind: 'send_status', targetId: '$mine', ok: false, reason: 'Not on WhatsApp' });
  });

  it('marks bridge-bot notices and encrypted events', () => {
    expect(
      normalizeEvent({ ...base, sender: BOT, content: { msgtype: 'm.notice', body: 'oops' } }, ctx),
    ).toMatchObject({ kind: 'message', fromBridge: true });
    expect(normalizeEvent({ ...base, type: 'm.room.encrypted', content: {} }, ctx)).toEqual({
      kind: 'encrypted',
    });
  });

  it('ignores state and unknown events', () => {
    expect(normalizeEvent({ type: 'm.room.topic', state_key: '', content: {} }, ctx)).toBeNull();
  });
});

describe('helpers', () => {
  it('round-trips reaction names', () => {
    expect(reactionName('❤️')).toBe('love');
    expect(reactionName('🔥')).toBe('🔥');
    expect(reactionKey('love')).toBe('❤️');
    expect(reactionKey('🔥')).toBe('🔥');
  });
  it('picks a msgtype from the mime type', () => {
    expect(msgtypeForMime('image/png')).toBe('m.image');
    expect(msgtypeForMime('application/pdf')).toBe('m.file');
  });
  it('cleans display names and reply fallbacks', () => {
    expect(cleanDisplayName('Bob (Signal)')).toBe('Bob');
    expect(stripReplyFallback('plain')).toBe('plain');
  });
  it('normalizes homeserver URLs and parses mxc URIs', () => {
    expect(normalizeHomeserverUrl('matrix.example.com/')).toBe('https://matrix.example.com');
    expect(normalizeHomeserverUrl('https://m.example.com/_matrix/client/v3')).toBe(
      'https://m.example.com',
    );
    expect(parseMxc('mxc://server.org/abc123')).toEqual({
      server: 'server.org',
      mediaId: 'abc123',
    });
    expect(parseMxc('https://nope')).toBeNull();
  });
});
