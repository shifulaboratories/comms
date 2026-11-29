'use server';

import { redirect } from 'next/navigation';
import { and, eq, isNull } from '@comms/db';
import { oauthGrants } from '@comms/db';
import { db } from '@/server/db';
import { requireWriter, requireDbUser } from '@/lib/session';
import { clientRedirect } from '@/lib/oauth';
import { publicBaseUrl } from '@/server/public-url';
import { checkAuthorizeRequest, type AuthorizeParams } from '@/server/oauth/authorize';
import { createAuthorizationCode } from '@/server/oauth/store';
import { revalidatePath } from 'next/cache';

const KEYS = [
  'response_type',
  'client_id',
  'redirect_uri',
  'code_challenge',
  'code_challenge_method',
  'state',
  'scope',
  'resource',
] as const;

/** The person clicked Allow or Cancel on the consent screen. */
export async function decideAuthorization(form: FormData) {
  // Connecting an app lets it act as you, so it's a write: not while viewing as someone.
  const user = await requireWriter();
  const params: AuthorizeParams = {};
  for (const k of KEYS) {
    const v = form.get(k);
    if (typeof v === 'string' && v) params[k] = v;
  }
  const issuer = await publicBaseUrl();
  const check = await checkAuthorizeRequest(params, issuer);
  if (check.kind === 'fatal') throw new Error(check.message);
  if (check.kind === 'redirect_error') redirect(check.url);

  if (form.get('decision') !== 'allow') {
    redirect(
      clientRedirect(check.redirectUri, {
        error: 'access_denied',
        error_description: 'The user declined.',
        state: check.state,
        iss: issuer,
      }),
    );
  }
  const code = await createAuthorizationCode({
    clientId: check.client.id,
    userId: user.id,
    redirectUri: check.redirectUri,
    codeChallenge: check.codeChallenge,
    scope: check.scope,
    resource: check.resource,
  });
  redirect(clientRedirect(check.redirectUri, { code, state: check.state, iss: issuer }));
}

export interface ConnectedApp {
  id: string;
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
}

export async function listConnectedApps(): Promise<ConnectedApp[]> {
  const me = await requireDbUser();
  const rows = await db.query.oauthGrants.findMany({
    where: and(eq(oauthGrants.userId, me.id), isNull(oauthGrants.revokedAt)),
    with: { client: { columns: { name: true } } },
    orderBy: (g, { desc }) => [desc(g.createdAt)],
  });
  return rows.map((g) => ({
    id: g.id,
    name: g.client?.name ?? 'MCP client',
    createdAt: g.createdAt.toISOString(),
    lastUsedAt: g.lastUsedAt ? g.lastUsedAt.toISOString() : null,
  }));
}

export async function disconnectApp(
  id: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const me = await requireWriter();
  const res = await db
    .update(oauthGrants)
    .set({ revokedAt: new Date() })
    .where(
      and(eq(oauthGrants.id, id), eq(oauthGrants.userId, me.id), isNull(oauthGrants.revokedAt)),
    )
    .returning({ id: oauthGrants.id });
  if (!res.length) return { ok: false, error: 'Already disconnected.' };
  revalidatePath('/settings/api');
  return { ok: true };
}
