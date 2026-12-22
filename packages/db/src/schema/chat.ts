import { pgTable, text, timestamp, index, unique, primaryKey } from 'drizzle-orm/pg-core';
import { genId, timestamps } from './_helpers.js';
import { pluginInstallations } from './plugins.js';
import { conversations } from './conversations.js';
import { messages } from './messages.js';
import { users } from './auth.js';

/**
 * Team chat apps (Slack, Microsoft Teams): the thread in a team channel that
 * mirrors a conversation. A conversation that is closed and later comes back
 * gets a new thread, so it can have several; the newest one is live, and a
 * reply in any of them still reaches the customer.
 */
export const chatThreads = pgTable(
  'chat_threads',
  {
    id: text('id').primaryKey().$defaultFn(genId('cht')),
    installationId: text('installation_id')
      .notNull()
      .references(() => pluginInstallations.id, { onDelete: 'cascade' }),
    conversationId: text('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    channelId: text('channel_id').notNull(),
    /** What a reply's payload names its thread by (Slack `thread_ts`, Teams root message id). */
    threadId: text('thread_id').notNull(),
    /** The first message, shown again whenever the card is redrawn. */
    opening: text('opening'),
    /** Set once the conversation was closed while this thread was live. */
    closedAt: timestamp('closed_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    unique('chat_threads_external_unq').on(t.installationId, t.channelId, t.threadId),
    index('chat_threads_conversation_idx').on(t.installationId, t.conversationId, t.createdAt),
  ],
);

/** Messages already mirrored, so a retried job never posts one twice. */
export const chatMessages = pgTable(
  'chat_messages',
  {
    installationId: text('installation_id')
      .notNull()
      .references(() => pluginInstallations.id, { onDelete: 'cascade' }),
    messageId: text('message_id')
      .notNull()
      .references(() => messages.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (m) => [primaryKey({ columns: [m.installationId, m.messageId] })],
);

/**
 * Who a Slack or Teams person is in Comms. Matched by verified email the first
 * time they act, or set by an admin; nobody unmatched can touch a conversation.
 */
export const chatPeople = pgTable(
  'chat_people',
  {
    id: text('id').primaryKey().$defaultFn(genId('chp')),
    installationId: text('installation_id')
      .notNull()
      .references(() => pluginInstallations.id, { onDelete: 'cascade' }),
    externalId: text('external_id').notNull(),
    name: text('name'),
    email: text('email'),
    userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
    /** `admin`: chosen by hand (including "nobody"), so email matching leaves it alone. */
    linkedBy: text('linked_by').$type<'email' | 'admin'>(),
    ...timestamps,
  },
  (p) => [unique('chat_people_external_unq').on(p.installationId, p.externalId)],
);

export type ChatThread = typeof chatThreads.$inferSelect;
export type ChatPerson = typeof chatPeople.$inferSelect;
