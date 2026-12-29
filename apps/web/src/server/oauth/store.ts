import 'server-only';
import { and, eq, gt, isNull, sql } from '@comms/db';
import { oauthClients, oauthCodes, oauthGrants, users, type OauthClient } from '@comms/db';
import { assertPublicUrl } from '@comms/core';
import { db } from '@/server/db';
import { genIdLike } from './ids';
import {
  ACCESS_PREFIX,
  ACCESS_TTL_S,
  CODE_TTL_S,
  REFRESH_PREFIX,
  REFRESH_TTL_S,
  isCimdClientId,
  newSecret,
  redirectUriAcceptable,
  sha256Hex,
  verifyPkce,
} from '@/lib/oauth';

export class OAuthError extends Error {
  constructor(
    public code: string,
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

// ---------------------------------------------------------------- clients

export interface RegisterInput {
  redirect_uris?: unknown;
  client_name?: unknown;
  token_endpoint_auth_method?: unknown;
  logo_uri?: unknown;
}

/** RFC 7591 dynamic client registration. */
export async function registerClient(input: RegisterInput) {
  const uris = Array.isArray(input.redirect_uris)
    ? input.redirect_uris.filter((u) => typeof u === 'string')
    : [];
  if (uris.length === 0) throw new OAuthError('invalid_redirect_uri', 'redirect_uris is required.');
  if (uris.length > 10 || uris.some((u) => u.length > 2000)) {
    throw new OAuthError('invalid_redirect_uri', 'Too many or too long redirect_uris.');
  }
  const bad = uris.find((u) => !redirectUriAcceptable(u));
  if (bad) throw new OAuthError('invalid_redirect_uri', `Redirect URI not allowed: ${bad}`);

  const method =
    typeof input.token_endpoint_auth_method === 'string'
      ? input.token_endpoint_auth_method
      : 'none';
  if (!['none', 'client_secret_post', 'client_secret_basic'].includes(method)) {
    throw new OAuthError(
      'invalid_client_metadata',
      `Unsupported token_endpoint_auth_method: ${method}`,
    );
  }
  const name =
    (typeof input.client_name === 'string' && input.client_name.trim().slice(0, 80)) ||
    'MCP client';
  const id = genIdLike('cli');
  const secret = method === 'none' ? null : newSecret('comms_cs_');
  await db.insert(oauthClients).values({
    id,
    name,
    kind: 'dcr',
    redirectUris: uris,
    secretHash: secret ? sha256Hex(secret) : null,
    logoUri: safeLogoUri(input.logo_uri),
  });
  return {
    client_id: id,
    ...(secret ? { client_secret: secret, client_secret_expires_at: 0 } : {}),
    client_id_issued_at: Math.floor(Date.now() / 1000),
    client_name: name,
    redirect_uris: uris,
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: method,
  };
}

/** Only an https logo is ever shown on the consent screen. */
export function safeLogoUri(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2000) return null;
  try {
    return new URL(value).protocol === 'https:' ? value : null;
  } catch {
    return null;
  }
}

const CIMD_TTL_MS = 24 * 60 * 60 * 1000;

/** Fetch a Client ID Metadata Document (the client id is its own URL). */
async function fetchCimd(
  clientId: string,
): Promise<{ name: string; redirectUris: string[]; logoUri: string | null }> {
  // Anyone can send us a client id URL before signing in, so never let it
  // point Comms at its own network (database, Redis, metadata endpoints, LAN).
  try {
    await assertPublicUrl(clientId);
  } catch {
    throw new OAuthError('invalid_client', 'The client id must be a public https URL.');
  }
  let res: Response;
  try {
    res = await fetch(clientId, {
      headers: { accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    throw new OAuthError('invalid_client', 'Could not fetch the client metadata document.');
  }
  if (!res.ok)
    throw new OAuthError('invalid_client', 'Could not fetch the client metadata document.');
  const text = await res.text();
  if (text.length > 64 * 1024)
    throw new OAuthError('invalid_client', 'Client metadata document is too large.');
  let doc: Record<string, unknown>;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new OAuthError('invalid_client', 'Client metadata document is not JSON.');
  }
  if (doc.client_id !== clientId)
    throw new OAuthError('invalid_client', 'client_id in the metadata document does not match.');
  const uris = Array.isArray(doc.redirect_uris)
    ? doc.redirect_uris.filter((u): u is string => typeof u === 'string')
    : [];
  if (uris.length === 0 || uris.some((u) => !redirectUriAcceptable(u))) {
    throw new OAuthError('invalid_client', 'Client metadata document has no usable redirect_uris.');
  }
  return {
    name:
      (typeof doc.client_name === 'string' && doc.client_name.slice(0, 80)) ||
      new URL(clientId).hostname,
    redirectUris: uris,
    logoUri: safeLogoUri(doc.logo_uri),
  };
}

/** Look up a client, fetching (and caching for a day) a CIMD client's metadata. */
export async function resolveClient(clientId: string): Promise<OauthClient> {
  const existing = await db.query.oauthClients.findFirst({ where: eq(oauthClients.id, clientId) });
  if (
    existing &&
    (existing.kind === 'dcr' ||
      Date.now() - (existing.lastUsedAt ?? existing.createdAt).getTime() < CIMD_TTL_MS)
  ) {
    return existing;
  }
  if (!isCimdClientId(clientId)) throw new OAuthError('invalid_client', 'Unknown client_id.');
  const meta = await fetchCimd(clientId);
  const [row] = await db
    .insert(oauthClients)
    .values({
      id: clientId,
      kind: 'cimd',
      name: meta.name,
      redirectUris: meta.redirectUris,
      logoUri: meta.logoUri,
      lastUsedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: oauthClients.id,
      set: {
        name: meta.name,
        redirectUris: meta.redirectUris,
        logoUri: meta.logoUri,
        lastUsedAt: new Date(),
      },
    })
    .returning();
  return row!;
}

/** Authenticate a client at the token endpoint (public clients send no secret). */
export async function authenticateClient(
  clientId: string,
  secret: string | null,
): Promise<OauthClient> {
  const client = await resolveClient(clientId);
  if (client.secretHash) {
    if (!secret || sha256Hex(secret) !== client.secretHash) {
      throw new OAuthError('invalid_client', 'Client authentication failed.', 401);
    }
  }
  return client;
}

// ---------------------------------------------------------------- codes

export async function createAuthorizationCode(input: {
  clientId: string;
  userId: string;
  redirectUri: string;
  codeChallenge: string;
  scope: string;
  resource: string | null;
}): Promise<string> {
  const code = newSecret('comms_ac_');
  await db.insert(oauthCodes).values({
    codeHash: sha256Hex(code),
    ...input,
    expiresAt: new Date(Date.now() + CODE_TTL_S * 1000),
  });
  return code;
}

// ---------------------------------------------------------------- tokens

function tokenResponse(access: string, refresh: string, scope: string) {
  return {
    access_token: access,
    token_type: 'Bearer',
    expires_in: ACCESS_TTL_S,
    refresh_token: refresh,
    scope,
  };
}

function freshPair() {
  const access = newSecret(ACCESS_PREFIX);
  const refresh = newSecret(REFRESH_PREFIX);
  const now = Date.now();
  return {
    access,
    refresh,
    cols: {
      accessTokenHash: sha256Hex(access),
      accessExpiresAt: new Date(now + ACCESS_TTL_S * 1000),
      refreshTokenHash: sha256Hex(refresh),
      refreshExpiresAt: new Date(now + REFRESH_TTL_S * 1000),
    },
  };
}

export async function exchangeCode(input: {
  client: OauthClient;
  code: string;
  redirectUri: string;
  codeVerifier: string;
}) {
  // Burn the code first so a replay can never mint a second grant.
  const [row] = await db
    .update(oauthCodes)
    .set({ usedAt: new Date() })
    .where(and(eq(oauthCodes.codeHash, sha256Hex(input.code)), isNull(oauthCodes.usedAt)))
    .returning();
  if (!row || row.expiresAt.getTime() < Date.now())
    throw new OAuthError('invalid_grant', 'Authorization code is invalid or expired.');
  if (row.clientId !== input.client.id)
    throw new OAuthError('invalid_grant', 'Code was issued to another client.');
  if (row.redirectUri !== input.redirectUri)
    throw new OAuthError('invalid_grant', 'redirect_uri does not match.');
  if (!verifyPkce(input.codeVerifier, row.codeChallenge))
    throw new OAuthError('invalid_grant', 'PKCE verification failed.');

  const user = await db.query.users.findFirst({
    where: eq(users.id, row.userId),
    columns: { status: true },
  });
  if (user?.status !== 'active')
    throw new OAuthError('invalid_grant', 'That account is not active.');

  const pair = freshPair();
  await db.insert(oauthGrants).values({
    id: genIdLike('grant'),
    clientId: row.clientId,
    userId: row.userId,
    scope: row.scope,
    resource: row.resource,
    ...pair.cols,
  });
  await db
    .update(oauthClients)
    .set({ lastUsedAt: new Date() })
    .where(eq(oauthClients.id, row.clientId));
  return tokenResponse(pair.access, pair.refresh, row.scope);
}

/** Refresh with rotation: the old refresh token dies in the same write that issues the new one. */
export async function refreshGrant(input: { client: OauthClient; refreshToken: string }) {
  const pair = freshPair();
  const [row] = await db
    .update(oauthGrants)
    .set(pair.cols)
    .where(
      and(
        eq(oauthGrants.refreshTokenHash, sha256Hex(input.refreshToken)),
        eq(oauthGrants.clientId, input.client.id),
        isNull(oauthGrants.revokedAt),
        gt(oauthGrants.refreshExpiresAt, sql`now()`),
      ),
    )
    .returning();
  if (!row) throw new OAuthError('invalid_grant', 'Refresh token is invalid, expired or revoked.');
  const user = await db.query.users.findFirst({
    where: eq(users.id, row.userId),
    columns: { status: true },
  });
  if (user?.status !== 'active')
    throw new OAuthError('invalid_grant', 'That account is not active.');
  return tokenResponse(pair.access, pair.refresh, row.scope);
}

/** Resolve an OAuth access token to its grant (for the MCP endpoint). */
export async function grantForAccessToken(token: string) {
  const [row] = await db
    .select({
      id: oauthGrants.id,
      userId: oauthGrants.userId,
      scope: oauthGrants.scope,
      lastUsedAt: oauthGrants.lastUsedAt,
      status: users.status,
    })
    .from(oauthGrants)
    .innerJoin(users, eq(users.id, oauthGrants.userId))
    .where(
      and(
        eq(oauthGrants.accessTokenHash, sha256Hex(token)),
        isNull(oauthGrants.revokedAt),
        gt(oauthGrants.accessExpiresAt, sql`now()`),
      ),
    )
    .limit(1);
  if (!row) return null;
  if (!row.lastUsedAt || Date.now() - row.lastUsedAt.getTime() > 60_000) {
    await db
      .update(oauthGrants)
      .set({ lastUsedAt: sql`now()` })
      .where(eq(oauthGrants.id, row.id));
  }
  return row;
}
