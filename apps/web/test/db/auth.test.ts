import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { createHash } from 'node:crypto';
import { getDb, closeDb, eq, users, apiTokens, oauthGrants } from '@comms/db';
import { resetDatabase } from '../../../../packages/db/test/support/reset.js';
import { authenticateApiRequest } from '../../src/server/api-auth';
import {
  registerClient,
  resolveClient,
  authenticateClient,
  createAuthorizationCode,
  exchangeCode,
  refreshGrant,
  grantForAccessToken,
  OAuthError,
} from '../../src/server/oauth/store';
import { generateApiToken } from '../../src/lib/api-token';
import { SCOPE_FOR_ACCESS } from '../../src/lib/access';

/**
 * How apps sign in to Comms: personal API tokens and OAuth (Claude, ChatGPT
 * and other MCP clients), against a real database.
 */
const db = getDb();
beforeEach(() => resetDatabase(db));
afterAll(() => closeDb());

async function makeUser(status: 'active' | 'disabled' = 'active') {
  const [u] = await db
    .insert(users)
    .values({
      email: `agent-${Math.random().toString(36).slice(2)}@shop.test`,
      name: 'Agent',
      status,
    })
    .returning();
  return u!;
}

const request = (token?: string) =>
  new Request('http://comms.test/api/mcp', {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });

describe('personal API tokens', () => {
  async function issue(userId: string, access = 'full') {
    const t = generateApiToken();
    const [row] = await db
      .insert(apiTokens)
      .values({ userId, name: 'laptop', tokenHash: t.hash, prefix: t.prefix, access })
      .returning();
    return { token: t.token, row: row! };
  }

  it('acts as the teammate who owns the token, at its access level', async () => {
    const user = await makeUser();
    const { token, row } = await issue(user.id, 'drafts');
    const res = await authenticateApiRequest(request(token));
    expect(res).toEqual({
      ok: true,
      actor: { userId: user.id, via: 'api_token', tokenId: row.id, access: 'drafts' },
    });
    const after = await db.query.apiTokens.findFirst({ where: eq(apiTokens.id, row.id) });
    expect(after!.lastUsedAt).toBeInstanceOf(Date);
  });

  it('asks for a token when there is none', async () => {
    expect(await authenticateApiRequest(request())).toMatchObject({ ok: false, status: 401 });
  });

  it('refuses a token that was revoked or never existed', async () => {
    const user = await makeUser();
    const { token, row } = await issue(user.id);
    await db.update(apiTokens).set({ revokedAt: new Date() }).where(eq(apiTokens.id, row.id));
    expect(await authenticateApiRequest(request(token))).toMatchObject({ ok: false, status: 401 });
    expect(await authenticateApiRequest(request(generateApiToken().token))).toMatchObject({
      ok: false,
      status: 401,
    });
  });

  it('refuses the token of a teammate who was removed', async () => {
    const user = await makeUser('disabled');
    const { token } = await issue(user.id);
    expect(await authenticateApiRequest(request(token))).toMatchObject({ ok: false, status: 403 });
  });

  it('falls back to read-only for an access level it does not recognise', async () => {
    const user = await makeUser();
    const { token } = await issue(user.id, 'everything');
    const res = await authenticateApiRequest(request(token));
    expect(res.ok && res.actor.access).toBe('read');
  });
});

describe('OAuth for MCP clients', () => {
  const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';
  const verifier = 'v'.repeat(43) + Math.random().toString(36).slice(2);
  const challenge = createHash('sha256').update(verifier).digest('base64url');

  /** Register a client and have `userId` approve it, as the consent screen does. */
  async function approve(userId: string, scope = 'mcp') {
    const reg = await registerClient({ redirect_uris: [REDIRECT], client_name: 'Claude' });
    const client = await resolveClient(reg.client_id);
    const code = await createAuthorizationCode({
      clientId: client.id,
      userId,
      redirectUri: REDIRECT,
      codeChallenge: challenge,
      scope,
      resource: null,
    });
    return { client, code };
  }

  it('runs the whole flow: register, approve, exchange, call, refresh', async () => {
    const user = await makeUser();
    const { client, code } = await approve(user.id);

    const tokens = await exchangeCode({
      client,
      code,
      redirectUri: REDIRECT,
      codeVerifier: verifier,
    });
    expect(tokens).toMatchObject({ token_type: 'Bearer', scope: 'mcp' });

    const res = await authenticateApiRequest(request(tokens.access_token));
    expect(res).toMatchObject({
      ok: true,
      actor: { userId: user.id, via: 'oauth', access: 'full' },
    });

    const next = await refreshGrant({ client, refreshToken: tokens.refresh_token });
    expect(next.access_token).not.toBe(tokens.access_token);
    // Rotation: both the old access token and the old refresh token are dead.
    expect(await grantForAccessToken(tokens.access_token)).toBeNull();
    await expect(refreshGrant({ client, refreshToken: tokens.refresh_token })).rejects.toThrow(
      OAuthError,
    );
    expect(await grantForAccessToken(next.access_token)).toMatchObject({ userId: user.id });
  });

  it('carries a read-only scope through to what the app may do', async () => {
    const user = await makeUser();
    const { client, code } = await approve(user.id, `mcp ${SCOPE_FOR_ACCESS.read}`);
    const tokens = await exchangeCode({
      client,
      code,
      redirectUri: REDIRECT,
      codeVerifier: verifier,
    });
    const res = await authenticateApiRequest(request(tokens.access_token));
    expect(res.ok && res.actor.access).toBe('read');
  });

  it('accepts a code once, never twice', async () => {
    const user = await makeUser();
    const { client, code } = await approve(user.id);
    await exchangeCode({ client, code, redirectUri: REDIRECT, codeVerifier: verifier });
    await expect(
      exchangeCode({ client, code, redirectUri: REDIRECT, codeVerifier: verifier }),
    ).rejects.toThrow(/invalid or expired/);
  });

  it('refuses a wrong PKCE verifier, and burns the code anyway', async () => {
    const user = await makeUser();
    const { client, code } = await approve(user.id);
    await expect(
      exchangeCode({ client, code, redirectUri: REDIRECT, codeVerifier: 'w'.repeat(43) }),
    ).rejects.toThrow(/PKCE/);
    await expect(
      exchangeCode({ client, code, redirectUri: REDIRECT, codeVerifier: verifier }),
    ).rejects.toThrow(/invalid or expired/);
  });

  it('refuses a code presented by another client or for another redirect', async () => {
    const user = await makeUser();
    const { code } = await approve(user.id);
    const other = await resolveClient(
      (await registerClient({ redirect_uris: [REDIRECT] })).client_id,
    );
    await expect(
      exchangeCode({ client: other, code, redirectUri: REDIRECT, codeVerifier: verifier }),
    ).rejects.toThrow(/another client/);

    const second = await approve(user.id);
    await expect(
      exchangeCode({
        client: second.client,
        code: second.code,
        redirectUri: 'https://evil.test/cb',
        codeVerifier: verifier,
      }),
    ).rejects.toThrow(/redirect_uri/);
  });

  it('stops working when the teammate is removed or the grant revoked', async () => {
    const user = await makeUser();
    const { client, code } = await approve(user.id);
    const tokens = await exchangeCode({
      client,
      code,
      redirectUri: REDIRECT,
      codeVerifier: verifier,
    });

    await db.update(users).set({ status: 'disabled' }).where(eq(users.id, user.id));
    expect(await authenticateApiRequest(request(tokens.access_token))).toMatchObject({
      ok: false,
      status: 403,
    });
    await expect(refreshGrant({ client, refreshToken: tokens.refresh_token })).rejects.toThrow(
      /not active/,
    );

    await db.update(users).set({ status: 'active' }).where(eq(users.id, user.id));
    await db.update(oauthGrants).set({ revokedAt: new Date() });
    expect(await authenticateApiRequest(request(tokens.access_token))).toMatchObject({
      ok: false,
      status: 401,
    });
  });

  it('requires the secret of a confidential client', async () => {
    const reg = await registerClient({
      redirect_uris: [REDIRECT],
      token_endpoint_auth_method: 'client_secret_post',
    });
    await expect(authenticateClient(reg.client_id, null)).rejects.toThrow(/authentication failed/);
    await expect(authenticateClient(reg.client_id, 'nope')).rejects.toThrow(
      /authentication failed/,
    );
    expect((await authenticateClient(reg.client_id, reg.client_secret!)).id).toBe(reg.client_id);
  });

  it('refuses to register a client with an unsafe redirect', async () => {
    await expect(registerClient({ redirect_uris: ['javascript:alert(1)'] })).rejects.toThrow(
      OAuthError,
    );
    await expect(registerClient({ redirect_uris: ['http://evil.test/cb'] })).rejects.toThrow(
      OAuthError,
    );
    await expect(registerClient({ redirect_uris: [] })).rejects.toThrow(OAuthError);
  });
});
