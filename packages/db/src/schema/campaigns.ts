import {
  pgTable,
  text,
  integer,
  timestamp,
  jsonb,
  boolean,
  index,
  unique,
} from 'drizzle-orm/pg-core';
import { genId, timestamps } from './_helpers.js';
import { contacts } from './contacts.js';
import { inboxes } from './inboxes.js';
import { conversations } from './conversations.js';
import { messages } from './messages.js';
import { users } from './auth.js';

/**
 * Marketing consent, one row per contact.
 *
 * Separate from `contacts.optedOutAt` on purpose. That column is the hard
 * carrier-level STOP and blocks EVERY outbound message, support replies
 * included. This table answers a narrower question: may we send this person
 * a campaign? The answer is no unless they said yes, so a contact with no row
 * is simply not subscribed — consent is never assumed.
 *
 * `history` keeps every change with who/what caused it, which is the evidence
 * an agency needs when a client asks "when did this person sign up?".
 */
export const campaignSubscriptions = pgTable(
  'campaign_subscriptions',
  {
    id: text('id').primaryKey().$defaultFn(genId('csub')),
    contactId: text('contact_id')
      .notNull()
      .unique()
      .references(() => contacts.id, { onDelete: 'cascade' }),
    /**
     * - `pending`: we asked (double opt-in) and are waiting for a YES.
     * - `subscribed`: they said yes; campaigns may reach them.
     * - `unsubscribed`: they said no or STOP; campaigns never reach them.
     */
    status: text('status', { enum: ['pending', 'subscribed', 'unsubscribed'] }).notNull(),
    /** How the current status came about: keyword, double_opt_in, manual, stop. */
    source: text('source').notNull(),
    subscribedAt: timestamp('subscribed_at', { withTimezone: true }),
    unsubscribedAt: timestamp('unsubscribed_at', { withTimezone: true }),
    history: jsonb('history')
      .$type<
        {
          status: string;
          source: string;
          at: string;
          userId?: string | null;
          messageId?: string | null;
          note?: string | null;
        }[]
      >()
      .notNull()
      .default([]),
    ...timestamps,
  },
  (s) => [index('campaign_subscriptions_status_idx').on(s.status)],
);

/** A one-to-many message sent to subscribed contacts. */
export const campaigns = pgTable(
  'campaigns',
  {
    id: text('id').primaryKey().$defaultFn(genId('camp')),
    name: text('name').notNull(),
    inboxId: text('inbox_id')
      .notNull()
      .references(() => inboxes.id, { onDelete: 'cascade' }),
    /** Supports {{first_name}}, {{name}} and {{org}}. */
    body: text('body').notNull(),
    /** Append "Reply STOP to opt out." — on by default, and strongly recommended. */
    includeOptOutText: boolean('include_opt_out_text').notNull().default(true),
    /** Empty = every subscriber; otherwise subscribers carrying any of these conversation tags. */
    audienceTagIds: jsonb('audience_tag_ids').$type<string[]>().notNull().default([]),
    status: text('status', {
      enum: ['draft', 'scheduled', 'sending', 'sent', 'cancelled'],
    })
      .notNull()
      .default('draft'),
    scheduledFor: timestamp('scheduled_for', { withTimezone: true }),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    createdByUserId: text('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    /** Seconds between two sends; keeps a burst from looking like spam to Apple. */
    paceSeconds: integer('pace_seconds').notNull().default(20),
    ...timestamps,
  },
  (c) => [index('campaigns_status_idx').on(c.status)],
);

/** One row per person a campaign targets, frozen when sending starts. */
export const campaignRecipients = pgTable(
  'campaign_recipients',
  {
    id: text('id').primaryKey().$defaultFn(genId('crec')),
    campaignId: text('campaign_id')
      .notNull()
      .references(() => campaigns.id, { onDelete: 'cascade' }),
    contactId: text('contact_id')
      .notNull()
      .references(() => contacts.id, { onDelete: 'cascade' }),
    conversationId: text('conversation_id').references(() => conversations.id, {
      onDelete: 'set null',
    }),
    messageId: text('message_id').references(() => messages.id, { onDelete: 'set null' }),
    status: text('status', { enum: ['pending', 'queued', 'skipped', 'failed'] })
      .notNull()
      .default('pending'),
    /** Why it was skipped or failed, in words an agent can act on. */
    reason: text('reason'),
    /** Set when the contact wrote back after the campaign reached them. */
    repliedAt: timestamp('replied_at', { withTimezone: true }),
    ...timestamps,
  },
  (r) => [
    unique('campaign_recipients_campaign_contact_unq').on(r.campaignId, r.contactId),
    index('campaign_recipients_campaign_idx').on(r.campaignId, r.status),
  ],
);
