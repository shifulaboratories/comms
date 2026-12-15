import { clientIp, hitRateLimit, logger } from '@comms/core';
import { parseBasicAuth } from '@/lib/oauth';
import { oauthError, json, preflight, tooManyRequests } from '@/server/oauth/http';
import { OAuthError, authenticateClient, exchangeCode, refreshGrant } from '@/server/oauth/store';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Read form-encoded params (the standard), tolerating JSON from lenient clients. */
async function params(req: Request): Promise<URLSearchParams> {
  const type = req.headers.get('content-type') ?? '';
  if (type.includes('application/json')) {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    return new URLSearchParams(Object.entries(body).map(([k, v]) => [k, String(v)]));
  }
  return new URLSearchParams(await req.text());
}

export async function POST(req: Request) {
  const rl = await hitRateLimit('oauth-token', clientIp(req.headers), {
    limit: 120,
    windowSeconds: 60,
  });
  if (!rl.allowed) return tooManyRequests(rl.retryAfterSeconds);
  const p = await params(req);
  const basic = parseBasicAuth(req.headers.get('authorization'));
  const clientId = basic?.id ?? p.get('client_id');
  const secret = basic?.secret ?? p.get('client_secret');
  if (!clientId) return oauthError('invalid_client', 'client_id is required.', 401);

  try {
    const client = await authenticateClient(clientId, secret);
    const grant = p.get('grant_type');
    if (grant === 'authorization_code') {
      const code = p.get('code');
      const redirectUri = p.get('redirect_uri');
      const verifier = p.get('code_verifier');
      if (!code || !redirectUri || !verifier) {
        return oauthError('invalid_request', 'code, redirect_uri and code_verifier are required.');
      }
      return json(await exchangeCode({ client, code, redirectUri, codeVerifier: verifier }));
    }
    if (grant === 'refresh_token') {
      const refreshToken = p.get('refresh_token');
      if (!refreshToken) return oauthError('invalid_request', 'refresh_token is required.');
      return json(await refreshGrant({ client, refreshToken }));
    }
    return oauthError('unsupported_grant_type', `Unsupported grant_type: ${grant ?? '(none)'}`);
  } catch (err) {
    if (err instanceof OAuthError) return oauthError(err.code, err.message, err.status);
    logger.error({ err: err instanceof Error ? err.message : String(err) }, 'oauth token failed');
    return oauthError('server_error', 'Token request failed.', 500);
  }
}
export const OPTIONS = preflight;
