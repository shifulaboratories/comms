import { pgTable, text, timestamp, jsonb, index } from 'drizzle-orm/pg-core';
import { users } from './auth.js';

/**
 * OAuth 2.1 for remote MCP clients (Claude, ChatGPT, Cursor, …).
 *
 * Comms is its own authorization server, so connecting an assistant is
 * "paste the URL, click Allow" — no tokens to copy. Clients arrive one of two
 * ways and both land here:
 *  - Dynamic Client Registration (RFC 7591): we mint an id like `cli_…`.
 *  - Client ID Metadata Documents: the client id IS an https URL serving the
 *    client's metadata; we cache what it said.
 */
export const oauthClients = pgTable('oauth_clients', {
  /** `cli_…` for registered clients, or the metadata URL for CIMD clients. */
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  kind: text('kind').$type<'dcr' | 'cimd'>().notNull(),
  redirectUris: jsonb('redirect_uris').$type<string[]>().notNull(),
  /** Only for confidential DCR clients (client_secret_post/basic). */
  secretHash: text('secret_hash'),
  logoUri: text('logo_uri'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
});

/** Single-use authorization codes (PKCE S256 only), valid for a few minutes. */
export const oauthCodes = pgTable('oauth_codes', {
  codeHash: text('code_hash').primaryKey(),
  clientId: text('client_id')
    .notNull()
    .references(() => oauthClients.id, { onDelete: 'cascade' }),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  redirectUri: text('redirect_uri').notNull(),
  codeChallenge: text('code_challenge').notNull(),
  scope: text('scope').notNull(),
  resource: text('resource'),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  usedAt: timestamp('used_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * One row per connection ("Claude, connected by Sam"). Access and refresh
 * tokens rotate in place, so revoking the row disconnects the app for good.
 * Only SHA-256 hashes are stored.
 */
export const oauthGrants = pgTable(
  'oauth_grants',
  {
    id: text('id').primaryKey(),
    clientId: text('client_id')
      .notNull()
      .references(() => oauthClients.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    scope: text('scope').notNull(),
    resource: text('resource'),
    accessTokenHash: text('access_token_hash').notNull().unique(),
    accessExpiresAt: timestamp('access_expires_at', { withTimezone: true }).notNull(),
    refreshTokenHash: text('refresh_token_hash').notNull().unique(),
    refreshExpiresAt: timestamp('refresh_expires_at', { withTimezone: true }).notNull(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('oauth_grants_user_idx').on(t.userId)],
);

export type OauthClient = typeof oauthClients.$inferSelect;
