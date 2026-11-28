import 'server-only';
import { and, eq, isNull, sql } from '@comms/db';
import { apiTokens, users } from '@comms/db';
import { db } from '@/server/db';
import { extractApiToken, hashApiToken, looksLikeApiToken } from '@/lib/api-token';
import type { ActingUser } from '@/lib/acting-user';

export type TokenAuth =
  | { ok: true; actor: ActingUser }
  | { ok: false; status: 401 | 403; message: string };

/**
 * Resolve a request's API token to the teammate it acts as.
 *
 * A revoked token, a token whose owner was disabled, and a token that never
 * existed all fail the same way from the outside — there is nothing useful to
 * tell a caller holding a bad token.
 */
export async function authenticateApiRequest(req: Request): Promise<TokenAuth> {
  const token = extractApiToken(req.headers);
  if (!token) {
    return {
      ok: false,
      status: 401,
      message:
        'Missing API token. Create one in Comms → Settings → API & MCP and send it as "Authorization: Bearer <token>".',
    };
  }
  if (!looksLikeApiToken(token)) return { ok: false, status: 401, message: 'Invalid API token.' };

  const [row] = await db
    .select({
      id: apiTokens.id,
      userId: apiTokens.userId,
      lastUsedAt: apiTokens.lastUsedAt,
      status: users.status,
    })
    .from(apiTokens)
    .innerJoin(users, eq(users.id, apiTokens.userId))
    .where(and(eq(apiTokens.tokenHash, hashApiToken(token)), isNull(apiTokens.revokedAt)))
    .limit(1);

  if (!row) return { ok: false, status: 401, message: 'Invalid API token.' };
  if (row.status !== 'active') {
    return { ok: false, status: 403, message: 'The teammate who owns this token is not active.' };
  }

  // "Last used" only needs minute precision; don't write on every call.
  if (!row.lastUsedAt || Date.now() - row.lastUsedAt.getTime() > 60_000) {
    await db
      .update(apiTokens)
      .set({ lastUsedAt: sql`now()` })
      .where(eq(apiTokens.id, row.id));
  }

  return { ok: true, actor: { userId: row.userId, via: 'api_token', tokenId: row.id } };
}
