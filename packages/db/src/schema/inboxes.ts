import { pgTable, text, boolean, integer, timestamp, jsonb } from 'drizzle-orm/pg-core';
import { genId, timestamps } from './_helpers.js';
import { channelType, channelProvider, connectionStatus } from './enums.js';

/**
 * A logical shared mailbox. For v1 each inbox is backed by one iMessage number
 * (one BlueBubbles connection). Future channels (WhatsApp, SMS) attach the same way.
 */
export const inboxes = pgTable('inboxes', {
  id: text('id').primaryKey().$defaultFn(genId('inbx')),
  name: text('name').notNull(),
  channelType: channelType('channel_type').notNull().default('imessage'),
  color: text('color').notNull().default('#000000'),
  isDefault: boolean('is_default').notNull().default(false),
  settings: jsonb('settings')
    .$type<{
      signature?: string;
      autoAssign?: boolean;
      assignStrategy?: 'round_robin' | 'least_busy';
      markReadOnReply?: boolean;
      sendTypingIndicators?: boolean;
      csatEnabled?: boolean;
      csatMessage?: string;
      /**
       * Only matters when an inbox has connections on DIFFERENT numbers. When
       * the number a conversation lives on is offline, reply from another
       * number in the inbox instead of waiting. Off by default, because the
       * customer sees the reply come from a number they didn't text. Backup
       * Macs on the SAME number always fail over; that needs no setting.
       */
      failoverAcrossNumbers?: boolean;
      /**
       * Optional Slack / Discord / generic incoming-webhook URL that gets a
       * message when a Mac behind this inbox goes offline or comes back, on
       * top of the in-app notification. Encrypted with APP_SECRET.
       */
      alertWebhookUrlEncrypted?: string;
    }>()
    .notNull()
    .default({}),
  ...timestamps,
});

/**
 * The transport connection that powers an inbox. For BlueBubbles: the server
 * URL, the encrypted shared password, the webhook secret we registered, and the
 * detected capabilities (Private API availability, server version).
 */
export const channelConnections = pgTable('channel_connections', {
  id: text('id').primaryKey().$defaultFn(genId('conn')),
  inboxId: text('inbox_id')
    .notNull()
    .references(() => inboxes.id, { onDelete: 'cascade' }),
  provider: channelProvider('provider').notNull().default('bluebubbles'),
  /** BlueBubbles server URL, or the Matrix homeserver URL. */
  serverUrl: text('server_url').notNull(),
  /**
   * AES-GCM encrypted credential: the BlueBubbles password, or the Matrix
   * access token. Never stored or logged in plaintext.
   */
  credentialsEncrypted: text('credentials_encrypted').notNull(),
  /** Secret embedded in the registered webhook URL to authenticate inbound posts. */
  webhookSecret: text('webhook_secret').notNull(),
  /** The webhook id returned by BlueBubbles, so we can update/delete it. */
  providerWebhookId: text('provider_webhook_id'),
  /**
   * Which COMMS_WEBHOOK_VERSION this connection is subscribed at. Re-POSTing
   * an existing webhook URL is a silent no-op on the BlueBubbles side, so
   * without this an existing install never picks up newly-added event types.
   */
  webhookVersion: integer('webhook_version').notNull().default(0),
  /** Last successful contact sync from the Mac's address book. */
  contactsSyncedAt: timestamp('contacts_synced_at', { withTimezone: true }),
  status: connectionStatus('status').notNull().default('pending'),
  capabilities: jsonb('capabilities')
    .$type<{
      privateApi?: boolean;
      serverVersion?: string;
      macosVersion?: string;
      proxyService?: string;
      /** Matrix: the account Comms is signed in as. */
      userId?: string;
      deviceId?: string;
      /** Matrix: bridged networks seen on this account, enabled or not. */
      detectedNetworks?: string[];
    }>()
    .notNull()
    .default({}),
  /**
   * Provider-specific, admin-editable settings. For a Matrix (Beeper bridge)
   * connection this holds which networks are switched on — empty by default,
   * so connecting an account ingests nothing until someone opts a network in.
   */
  settings: jsonb('settings')
    .$type<{
      enabledNetworks?: string[];
      autoJoinInvites?: boolean;
    }>()
    .notNull()
    .default({}),
  /** Matrix: the `/sync` position to resume from. Null means "start fresh". */
  syncCursor: text('sync_cursor'),
  /**
   * Failover order within the inbox: lower goes first, 0 is the primary.
   * A single-Mac inbox never looks at this.
   */
  priority: integer('priority').notNull().default(0),
  /** Operator-given name, e.g. "Office Mac mini". Shown in alerts. */
  label: text('label'),
  /**
   * The iMessage address this Mac is signed in as (phone or email). Detected
   * from BlueBubbles on each heartbeat when the server reports it. Two
   * connections with the same address are backups of each other.
   */
  address: text('address'),
  /** Paused by an operator: kept connected, but only used if nothing else is up. */
  paused: boolean('paused').notNull().default(false),
  /** When the current outage began; null while healthy. Drives "down for 12 min". */
  downSince: timestamp('down_since', { withTimezone: true }),
  lastHeartbeatAt: timestamp('last_heartbeat_at', { withTimezone: true }),
  lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),
  lastError: text('last_error'),
  ...timestamps,
});
