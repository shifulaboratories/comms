import { clientIp, hitRateLimit, logger } from '@comms/core';
import { json, oauthError, preflight, tooManyRequests } from '@/server/oauth/http';
import { OAuthError, registerClient } from '@/server/oauth/store';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** RFC 7591 dynamic client registration. Open by design: a client can do nothing until a person approves it. */
export async function POST(req: Request) {
  const rl = await hitRateLimit('oauth-register', clientIp(req.headers), {
    limit: 30,
    windowSeconds: 3600,
  });
  if (!rl.allowed) return tooManyRequests(rl.retryAfterSeconds);
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return oauthError('invalid_client_metadata', 'Body must be JSON.');
  }
  try {
    return json(await registerClient(body), 201);
  } catch (err) {
    if (err instanceof OAuthError) return oauthError(err.code, err.message, err.status);
    logger.error(
      { err: err instanceof Error ? err.message : String(err) },
      'oauth register failed',
    );
    return oauthError('server_error', 'Registration failed.', 500);
  }
}
export const OPTIONS = preflight;
