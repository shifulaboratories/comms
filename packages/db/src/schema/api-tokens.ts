import { pgTable, text, timestamp, index } from 'drizzle-orm/pg-core';
import { genId } from './_helpers.js';
import { users } from './auth.js';

/**
 * Personal API tokens. A token acts AS the user who minted it: same role, same
 * permissions, same name on every reply it sends. That is what lets an MCP
 * client (Claude, Cursor, a script) work the inbox like a teammate without a
 * second permission model to keep in sync.
 *
 * Only a SHA-256 of the token is stored. The plaintext is shown once, at
 * creation, and never again.
 */
export const apiTokens = pgTable(
  'api_tokens',
  {
    id: text('id').primaryKey().$defaultFn(genId('tok')),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Human label, e.g. "Claude Desktop" — shown in the token list. */
    name: text('name').notNull(),
    /** Hex SHA-256 of the full token. Unique: the lookup key on every request. */
    tokenHash: text('token_hash').notNull().unique(),
    /** First characters of the token, so a user can tell two tokens apart. */
    prefix: text('prefix').notNull(),
    /**
     * What the token may do: 'full', 'drafts' (never messages a customer) or
     * 'read'. Enforced in the app; see apps/web/src/lib/access.ts.
     */
    access: text('access').notNull().default('full'),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('api_tokens_user_idx').on(t.userId)],
);

export type ApiToken = typeof apiTokens.$inferSelect;
