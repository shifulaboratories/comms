import {
  pgTable,
  text,
  jsonb,
  boolean,
  integer,
  timestamp,
  index,
  unique,
  primaryKey,
} from 'drizzle-orm/pg-core';
import { genId, timestamps } from './_helpers.js';
import { users } from './auth.js';
import { contacts } from './contacts.js';

/**
 * Apps (plugins) an admin has installed. Nothing is installed by default: an
 * empty table means no lookups run, nothing syncs and no event is fanned out.
 *
 * `pluginId` is the manifest id. Built-in and package plugins resolve their
 * code by that id; remote plugins carry their manifest here, fetched from
 * `manifestUrl` at install time.
 */
export const pluginInstallations = pgTable('plugin_installations', {
  id: text('id').primaryKey().$defaultFn(genId('plg')),
  pluginId: text('plugin_id').notNull().unique(),
  /** builtin (ships with Comms) · package (COMMS_PLUGINS) · remote (installed by URL). */
  source: text('source').$type<'builtin' | 'package' | 'remote'>().notNull(),
  /** Snapshot of the manifest; authoritative for remote plugins. */
  manifest: jsonb('manifest').$type<Record<string, unknown>>().notNull(),
  manifestUrl: text('manifest_url'),
  enabled: boolean('enabled').notNull().default(true),
  /** Non-secret settings, as entered. */
  settings: jsonb('settings').$type<Record<string, unknown>>().notNull().default({}),
  /** Secret settings, AES-GCM encrypted JSON (see core/crypto). */
  secretsEncrypted: text('secrets_encrypted'),
  /** Remote plugins: the signing secret Comms uses to call the plugin, encrypted. */
  signingSecretEncrypted: text('signing_secret_encrypted'),
  /** CRM pull cursor (opaque to Comms). */
  syncCursor: text('sync_cursor'),
  lastSyncAt: timestamp('last_sync_at', { withTimezone: true }),
  lastError: text('last_error'),
  lastErrorAt: timestamp('last_error_at', { withTimezone: true }),
  installedBy: text('installed_by').references(() => users.id, { onDelete: 'set null' }),
  ...timestamps,
});

/** A Comms contact ↔ the same person in a CRM. */
export const pluginLinks = pgTable(
  'plugin_links',
  {
    id: text('id').primaryKey().$defaultFn(genId('plk')),
    installationId: text('installation_id')
      .notNull()
      .references(() => pluginInstallations.id, { onDelete: 'cascade' }),
    contactId: text('contact_id')
      .notNull()
      .references(() => contacts.id, { onDelete: 'cascade' }),
    externalId: text('external_id').notNull(),
    externalUrl: text('external_url'),
    syncedAt: timestamp('synced_at', { withTimezone: true }).notNull().defaultNow(),
    ...timestamps,
  },
  (l) => [
    unique('plugin_links_installation_contact_unq').on(l.installationId, l.contactId),
    index('plugin_links_external_idx').on(l.installationId, l.externalId),
  ],
);

/** Per-installation key/value storage handed to plugins (`ctx.storage`). */
export const pluginStorage = pgTable(
  'plugin_storage',
  {
    installationId: text('installation_id')
      .notNull()
      .references(() => pluginInstallations.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    value: jsonb('value').$type<unknown>(),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (s) => [primaryKey({ columns: [s.installationId, s.key] })],
);

/**
 * Outbound webhook endpoints (the public API's push half). Each delivery is
 * signed with the endpoint's secret — see `@comms/plugin-sdk` verifySignature.
 */
export const webhookEndpoints = pgTable('webhook_endpoints', {
  id: text('id').primaryKey().$defaultFn(genId('whk')),
  url: text('url').notNull(),
  description: text('description'),
  /** Event types, or ['*'] for everything. */
  events: jsonb('events').$type<string[]>().notNull().default(['*']),
  secretEncrypted: text('secret_encrypted').notNull(),
  enabled: boolean('enabled').notNull().default(true),
  /** Reset on every success; the endpoint is switched off after too many. */
  consecutiveFailures: integer('consecutive_failures').notNull().default(0),
  disabledReason: text('disabled_reason'),
  lastDeliveryAt: timestamp('last_delivery_at', { withTimezone: true }),
  lastStatus: integer('last_status'),
  createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
  /**
   * Set for subscriptions an automation tool made through the API (REST
   * hooks): 'zapier', 'make', 'n8n' or 'api'. Null for endpoints made in
   * Settings. A hook is removed when its tool says it is gone (HTTP 410) or
   * when the token that made it is revoked.
   */
  source: text('source'),
  /** The API token or OAuth grant that created this hook (REST hooks only). */
  ownerTokenId: text('owner_token_id'),
  ...timestamps,
});

/** Recent delivery attempts, for the "recent deliveries" view. Pruned by the worker. */
export const webhookDeliveries = pgTable(
  'webhook_deliveries',
  {
    id: text('id').primaryKey().$defaultFn(genId('whd')),
    endpointId: text('endpoint_id')
      .notNull()
      .references(() => webhookEndpoints.id, { onDelete: 'cascade' }),
    eventId: text('event_id').notNull(),
    eventType: text('event_type').notNull(),
    ok: boolean('ok').notNull(),
    responseStatus: integer('response_status'),
    error: text('error'),
    attempt: integer('attempt').notNull().default(1),
    durationMs: integer('duration_ms'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (d) => [index('webhook_deliveries_endpoint_idx').on(d.endpointId, d.createdAt)],
);

export type PluginInstallation = typeof pluginInstallations.$inferSelect;
export type WebhookEndpoint = typeof webhookEndpoints.$inferSelect;
