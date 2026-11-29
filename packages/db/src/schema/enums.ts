import { pgEnum } from 'drizzle-orm/pg-core';

export const userStatus = pgEnum('user_status', ['active', 'invited', 'disabled']);

/**
 * The messaging network of a conversation. iMessage comes from BlueBubbles;
 * the rest arrive through Matrix bridges (see @comms/core `NETWORKS`).
 * `multi` marks an inbox that carries several bridged networks at once, and
 * `other` a bridged chat whose network couldn't be identified.
 */
export const channelType = pgEnum('channel_type', [
  'imessage',
  'whatsapp',
  'instagram',
  'messenger',
  'signal',
  'telegram',
  'sms',
  'linkedin',
  'discord',
  'slack',
  'x',
  'other',
  'multi',
]);

/** Concrete integration provider behind a channel. */
export const channelProvider = pgEnum('channel_provider', ['bluebubbles', 'matrix']);

export const connectionStatus = pgEnum('connection_status', [
  'pending',
  'connected',
  'disconnected',
  'error',
]);

/** Ticket lifecycle, applied directly to a conversation (a conversation IS the ticket). */
export const conversationStatus = pgEnum('conversation_status', [
  'open',
  'pending',
  'snoozed',
  'closed',
]);

export const priority = pgEnum('priority', ['low', 'normal', 'high', 'urgent']);

/**
 * What KIND of correspondent this thread is with — the axis a split inbox
 * divides on. Detected from traffic rather than declared: a business number
 * receives far more verification codes and delivery notices than it does
 * customers, and mixing those into one list is what makes the list useless.
 */
export const conversationKind = pgEnum('conversation_kind', [
  /** A named human we have context on. The default, and the only one that matters. */
  'person',
  /** Nobody we know yet. Feeds the screener. */
  'unknown',
  /** One-way machine traffic: delivery notices, appointment reminders, alerts. */
  'automated',
  /** Verification / 2FA codes. Read once, never replied to, disposable. */
  'otp',
]);

export const messageDirection = pgEnum('message_direction', ['inbound', 'outbound']);

export const messageAuthorType = pgEnum('message_author_type', [
  'contact', // the customer
  'agent', // a Comms user
  'system', // generated timeline events (assigned, closed, …)
  'external', // sent from the Mac/iPhone outside Comms (echo with no tempGuid)
]);

export const messageStatus = pgEnum('message_status', [
  'queued',
  'sending',
  'sent',
  'delivered',
  'read',
  'failed',
]);

/** How we can reach a contact. */
export const identityKind = pgEnum('identity_kind', ['phone', 'email', 'handle']);

export const attachmentStatus = pgEnum('attachment_status', ['pending', 'stored', 'failed']);
