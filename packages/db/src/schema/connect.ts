import {
  pgTable,
  text,
  jsonb,
  boolean,
  timestamp,
  index,
  unique,
  uniqueIndex,
  primaryKey,
} from 'drizzle-orm/pg-core';
import { genId, timestamps } from './_helpers.js';
import { users } from './auth.js';
import { inboxes } from './inboxes.js';
import { conversations } from './conversations.js';
import { messages } from './messages.js';

/**
 * An outside inbox (GoHighLevel, HubSpot, Zendesk) that shows a Comms inbox's
 * texts and can send through it. Empty unless an admin connects one, and a new
 * connection stays off until they switch it on.
 */
export const connectConnections = pgTable(
  'connect_connections',
  {
    id: text('id').primaryKey().$defaultFn(genId('cxn')),
    provider: text('provider').$type<'gohighlevel' | 'hubspot' | 'zendesk'>().notNull(),
    /** Their id for the account: GoHighLevel location, HubSpot portal, Zendesk app. */
    externalAccountId: text('external_account_id').notNull(),
    label: text('label').notNull(),
    inboxId: text('inbox_id').references(() => inboxes.id, { onDelete: 'set null' }),
    /** Whether messages flow. Signing in alone never texts anyone. */
    enabled: boolean('enabled').notNull().default(false),
    /** Only messages from this moment on are copied out, never the history before it. */
    activatedAt: timestamp('activated_at', { withTimezone: true }),
    /** OAuth tokens or API keys, AES-GCM encrypted JSON (see core/crypto). */
    credentialsEncrypted: text('credentials_encrypted'),
    tokenExpiresAt: timestamp('token_expires_at', { withTimezone: true }),
    settings: jsonb('settings').$type<Record<string, unknown>>().notNull().default({}),
    /** `disconnected`: the other side revoked us; an admin has to sign in again. */
    status: text('status').$type<'connected' | 'disconnected'>().notNull().default('connected'),
    lastError: text('last_error'),
    lastErrorAt: timestamp('last_error_at', { withTimezone: true }),
    createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (c) => [unique('connect_connections_account_unq').on(c.provider, c.externalAccountId)],
);

/** A Comms conversation ↔ the same person's thread on the other side. */
export const connectThreads = pgTable(
  'connect_threads',
  {
    connectionId: text('connection_id')
      .notNull()
      .references(() => connectConnections.id, { onDelete: 'cascade' }),
    conversationId: text('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    externalContactId: text('external_contact_id'),
    externalThreadId: text('external_thread_id'),
    ...timestamps,
  },
  (t) => [
    primaryKey({ columns: [t.connectionId, t.conversationId] }),
    index('connect_threads_external_idx').on(t.connectionId, t.externalThreadId),
  ],
);

/**
 * Every message that crossed a connection, in either direction. It is what
 * stops a message being sent or copied twice, carries delivery reports back,
 * and is what the send limits count.
 */
export const connectMessages = pgTable(
  'connect_messages',
  {
    id: text('id').primaryKey().$defaultFn(genId('cxm')),
    connectionId: text('connection_id')
      .notNull()
      .references(() => connectConnections.id, { onDelete: 'cascade' }),
    conversationId: text('conversation_id').references(() => conversations.id, {
      onDelete: 'cascade',
    }),
    messageId: text('message_id').references(() => messages.id, { onDelete: 'cascade' }),
    /** `in`: written over there, sent by Comms. `out`: copied from Comms to there. */
    direction: text('direction').$type<'in' | 'out'>().notNull(),
    /** Their message id. Null while a copy is on its way out. */
    externalId: text('external_id'),
    /** This message started a conversation with someone who had never texted us. */
    opener: boolean('opener').notNull().default(false),
    /** The last status we reported back. */
    reportedStatus: text('reported_status'),
    error: text('error'),
    ...timestamps,
  },
  (m) => [
    unique('connect_messages_external_unq').on(m.connectionId, m.externalId),
    uniqueIndex('connect_messages_message_unq').on(m.connectionId, m.messageId),
    index('connect_messages_created_idx').on(m.connectionId, m.createdAt),
  ],
);

export type ConnectConnection = typeof connectConnections.$inferSelect;
export type ConnectThread = typeof connectThreads.$inferSelect;
export type ConnectMessage = typeof connectMessages.$inferSelect;
