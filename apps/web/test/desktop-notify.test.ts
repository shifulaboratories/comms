import { describe, it, expect } from 'vitest';
import {
  pickAlerts,
  titleWithCount,
  type NotifiableMessage,
  type NotifiableRow,
} from '../src/lib/desktop-notify';

const NOW = Date.parse('2026-12-04T12:00:00Z');

const row = (over: Partial<NotifiableRow> = {}): NotifiableRow => ({
  id: 'conv_1',
  status: 'open',
  kind: 'person',
  mutedAt: null,
  assigneeId: null,
  isGroup: false,
  title: null,
  providerChatGuid: 'iMessage;-;+14155550188',
  contact: { displayName: 'Dana Ruiz', identities: [{ value: '+14155550188' }] },
  ...over,
});

const msg = (over: Partial<NotifiableMessage> = {}): NotifiableMessage => ({
  id: 'msg_1',
  body: 'Is my order still on for Friday?',
  direction: 'inbound',
  authorType: 'contact',
  isPrivateNote: false,
  reactionType: null,
  createdAt: new Date(NOW - 5_000).toISOString(),
  attachments: [],
  ...over,
});

function pick(r: NotifiableRow, m: NotifiableMessage, extra: { watching?: string | null } = {}) {
  return pickAlerts({
    rows: [r],
    messages: { [r.id]: [m] },
    createdIds: new Set([m.id]),
    userId: 'usr_me',
    watching: extra.watching ?? null,
    now: NOW,
  });
}

describe('pickAlerts', () => {
  it('alerts for a new customer message in an unassigned thread', () => {
    expect(pick(row(), msg())).toEqual([
      {
        messageId: 'msg_1',
        conversationId: 'conv_1',
        title: 'Dana Ruiz',
        body: 'Is my order still on for Friday?',
      },
    ]);
  });

  it('alerts for threads assigned to me, not to a teammate', () => {
    expect(pick(row({ assigneeId: 'usr_me' }), msg())).toHaveLength(1);
    expect(pick(row({ assigneeId: 'usr_other' }), msg())).toEqual([]);
  });

  it('stays quiet for muted threads and machine traffic', () => {
    expect(pick(row({ mutedAt: new Date() }), msg())).toEqual([]);
    expect(pick(row({ kind: 'otp' }), msg())).toEqual([]);
    expect(pick(row({ kind: 'automated' }), msg())).toEqual([]);
    expect(pick(row({ kind: 'unknown' }), msg())).toHaveLength(1);
  });

  it('skips our own replies, notes and reactions', () => {
    expect(pick(row(), msg({ direction: 'outbound', authorType: 'agent' }))).toEqual([]);
    expect(pick(row(), msg({ isPrivateNote: true }))).toEqual([]);
    expect(pick(row(), msg({ reactionType: 'love' }))).toEqual([]);
  });

  it('skips the thread you are looking at', () => {
    expect(pick(row(), msg(), { watching: 'conv_1' })).toEqual([]);
  });

  it('skips updates to messages that were not just created', () => {
    expect(
      pickAlerts({
        rows: [row()],
        messages: { conv_1: [msg()] },
        createdIds: new Set(),
        userId: 'usr_me',
        watching: null,
        now: NOW,
      }),
    ).toEqual([]);
  });

  it('skips stale catch-up messages', () => {
    expect(pick(row(), msg({ createdAt: new Date(NOW - 10 * 60_000).toISOString() }))).toEqual([]);
  });

  it('describes a message with no text by its attachment', () => {
    const [alert] = pick(row(), msg({ body: null, attachments: [{ mimeType: 'image/heic' }] }));
    expect(alert!.body).toBe('Sent a photo');
  });

  it('names a thread with no contact by its formatted number', () => {
    const [alert] = pick(row({ contact: null }), msg());
    expect(alert!.title).toBe('(415) 555-0188');
  });
});

describe('titleWithCount', () => {
  it('prefixes the count', () => {
    expect(titleWithCount('Inbox · Comms', 3)).toBe('(3) Inbox · Comms');
  });

  it('replaces an existing prefix instead of stacking', () => {
    expect(titleWithCount('(3) Inbox · Comms', 4)).toBe('(4) Inbox · Comms');
  });

  it('removes the prefix at zero', () => {
    expect(titleWithCount('(3) Comms', 0)).toBe('Comms');
  });

  it('caps at 99+', () => {
    expect(titleWithCount('Comms', 250)).toBe('(99+) Comms');
    expect(titleWithCount('(99+) Comms', 2)).toBe('(2) Comms');
  });
});
