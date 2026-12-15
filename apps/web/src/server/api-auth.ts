import 'server-only';
import { and, eq, isNull, sql } from '@comms/db';
import { apiTokens, users } from '@comms/db';
import { hitRateLimit } from '@comms/core';
import { db } from '@/server/db';
import { extractApiToken, hashApiToken, looksLikeApiToken } from '@/lib/api-token';
import type { ActingUser } from '@/lib/acting-user';
import { ACCESS_PREFIX } from '@/lib/oauth';
import { accessFromScope, isAccess } from '@/lib/access';
import { grantForAccessToken } from '@/server/oauth/store';

export type TokenAuth =
  | { ok: true; actor: ActingUser }
  | { ok: false; status: 401 | 403; message: string }
  | { ok: false; status: 429; message: string; retryAfterSeconds: number };

/** Requests per minute one token (or one connected app) may make. */
export const API_REQUESTS_PER_MINUTE = 600;

/** A runaway agent loop shouldn't be able to flood the database or a customer. */
async function throttle(auth: Extract<TokenAuth, { ok: true }>): Promise<TokenAuth> {
  const rl = await hitRateLimit('api', `${auth.actor.via}:${auth.actor.tokenId}`, {
    limit: API_REQUESTS_PER_MINUTE,
    windowSeconds: 60,
  });
  if (rl.allowed) return auth;
  return {
    ok: false,
    status: 429,
    message: `Rate limit: at most ${API_REQUESTS_PER_MINUTE} requests a minute per token. Retry in ${rl.retryAfterSeconds}s.`,
    retryAfterSeconds: rl.retryAfterSeconds,
  };
}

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
        'Authorization required. Connect this app from Comms (Settings → API & MCP) or send a personal token as "Authorization: Bearer <token>".',
    };
  }
  // OAuth access token (Claude, ChatGPT and other connectors).
  if (token.startsWith(ACCESS_PREFIX)) {
    const grant = await grantForAccessToken(token);
    if (!grant) return { ok: false, status: 401, message: 'Invalid or expired access token.' };
    if (grant.status !== 'active') {
      return {
        ok: false,
        status: 403,
        message: 'The teammate who connected this app is not active.',
      };
    }
    return throttle({
      ok: true,
      actor: {
        userId: grant.userId,
        via: 'oauth',
        tokenId: grant.id,
        access: accessFromScope(grant.scope),
      },
    });
  }
  if (!looksLikeApiToken(token)) return { ok: false, status: 401, message: 'Invalid API token.' };

  const [row] = await db
    .select({
      id: apiTokens.id,
      userId: apiTokens.userId,
      access: apiTokens.access,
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

  return throttle({
    ok: true,
    actor: {
      userId: row.userId,
      via: 'api_token',
      tokenId: row.id,
      access: isAccess(row.access) ? row.access : 'read',
    },
  });
}
