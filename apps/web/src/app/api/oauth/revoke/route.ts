import { eq, or } from '@comms/db';
import { oauthGrants } from '@comms/db';
import { db } from '@/server/db';
import { sha256Hex } from '@/lib/oauth';
import { preflight, CORS } from '@/server/oauth/http';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** RFC 7009: revoking either token of a grant ends the whole connection. Always 200. */
export async function POST(req: Request) {
  const p = new URLSearchParams(await req.text());
  const token = p.get('token');
  if (token) {
    const h = sha256Hex(token);
    await db
      .update(oauthGrants)
      .set({ revokedAt: new Date() })
      .where(or(eq(oauthGrants.accessTokenHash, h), eq(oauthGrants.refreshTokenHash, h)));
  }
  return new Response(null, { status: 200, headers: CORS });
}
export const OPTIONS = preflight;
