'use server';

import { revalidatePath } from 'next/cache';
import { and, desc, eq, isNull, sql } from '@comms/db';
import { apiTokens } from '@comms/db';
import { db } from '@/server/db';
import { requireDbUser, requireWriter } from '@/lib/session';
import { generateApiToken } from '@/lib/api-token';
import { isAccess, type Access } from '@/lib/access';

export interface ApiTokenRow {
  id: string;
  name: string;
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  access: Access;
}

/** A person's own live tokens. Tokens are personal: nobody lists anyone else's. */
export async function listMyApiTokens(): Promise<ApiTokenRow[]> {
  const me = await requireDbUser();
  const rows = await db.query.apiTokens.findMany({
    where: and(eq(apiTokens.userId, me.id), isNull(apiTokens.revokedAt)),
    orderBy: [desc(apiTokens.createdAt)],
  });
  return rows.map((t) => ({
    id: t.id,
    name: t.name,
    prefix: t.prefix,
    createdAt: t.createdAt.toISOString(),
    lastUsedAt: t.lastUsedAt ? t.lastUsedAt.toISOString() : null,
    access: isAccess(t.access) ? t.access : 'read',
  }));
}

const MAX_TOKENS = 20;

/** Mint a token. The plaintext is returned exactly once and never stored. */
export async function createApiToken(
  name: string,
  access: Access = 'full',
): Promise<{ ok: true; token: string; row: ApiTokenRow } | { ok: false; error: string }> {
  // A token can act as you, so minting one is a write — not allowed while viewing as someone.
  const me = await requireWriter();
  const label = name.trim().slice(0, 60);
  if (!isAccess(access)) return { ok: false, error: 'Unknown access level.' };
  if (!label) return { ok: false, error: 'Give the token a name, like "Claude Desktop".' };

  const [{ n } = { n: 0 }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(apiTokens)
    .where(and(eq(apiTokens.userId, me.id), isNull(apiTokens.revokedAt)));
  if (n >= MAX_TOKENS)
    return { ok: false, error: `You already have ${MAX_TOKENS} tokens. Revoke one first.` };

  const { token, hash, prefix } = generateApiToken();
  const [row] = await db
    .insert(apiTokens)
    .values({ userId: me.id, name: label, tokenHash: hash, prefix, access })
    .returning();
  if (!row) return { ok: false, error: 'Could not create the token.' };

  revalidatePath('/settings/api');
  return {
    ok: true,
    token,
    row: {
      id: row.id,
      name: row.name,
      prefix: row.prefix,
      createdAt: row.createdAt.toISOString(),
      lastUsedAt: null,
      access,
    },
  };
}

export async function revokeApiToken(
  id: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const me = await requireWriter();
  const res = await db
    .update(apiTokens)
    .set({ revokedAt: new Date() })
    .where(and(eq(apiTokens.id, id), eq(apiTokens.userId, me.id), isNull(apiTokens.revokedAt)))
    .returning({ id: apiTokens.id });
  if (res.length === 0) return { ok: false, error: 'Token not found.' };
  revalidatePath('/settings/api');
  return { ok: true };
}

/** Change what a token may do. Takes effect on its next request. */
export async function setApiTokenAccess(
  id: string,
  access: Access,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const me = await requireWriter();
  if (!isAccess(access)) return { ok: false, error: 'Unknown access level.' };
  const res = await db
    .update(apiTokens)
    .set({ access })
    .where(and(eq(apiTokens.id, id), eq(apiTokens.userId, me.id), isNull(apiTokens.revokedAt)))
    .returning({ id: apiTokens.id });
  if (!res.length) return { ok: false, error: 'That token was revoked.' };
  revalidatePath('/settings/api');
  return { ok: true };
}
