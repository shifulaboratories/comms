import 'server-only';
import { grantedScope, redirectUriAllowed, resourceMatches, clientRedirect } from '@/lib/oauth';
import { OAuthError, resolveClient } from './store';
import type { OauthClient } from '@comms/db';

export interface AuthorizeParams {
  response_type?: string;
  client_id?: string;
  redirect_uri?: string;
  code_challenge?: string;
  code_challenge_method?: string;
  state?: string;
  scope?: string;
  resource?: string;
}

export type AuthorizeCheck =
  /** Can't trust the redirect target: show the error on our own page. */
  | { kind: 'fatal'; message: string }
  /** The client is known and the redirect is safe: report errors back to it. */
  | { kind: 'redirect_error'; url: string }
  | {
      kind: 'ok';
      client: OauthClient;
      redirectUri: string;
      codeChallenge: string;
      scope: string;
      resource: string | null;
      state: string | undefined;
    };

/**
 * Validate an /oauth/authorize request. Shared by the consent page (to
 * render) and the approve action (to act), so a tampered form can't approve
 * anything the page wouldn't have shown.
 */
export async function checkAuthorizeRequest(
  p: AuthorizeParams,
  issuer: string,
): Promise<AuthorizeCheck> {
  if (!p.client_id) return { kind: 'fatal', message: 'This link is missing a client_id.' };
  let client: OauthClient;
  try {
    client = await resolveClient(p.client_id);
  } catch (err) {
    return { kind: 'fatal', message: err instanceof OAuthError ? err.message : 'Unknown app.' };
  }
  const redirectUri =
    p.redirect_uri ?? (client.redirectUris.length === 1 ? client.redirectUris[0] : undefined);
  if (!redirectUri || !redirectUriAllowed(client.redirectUris, redirectUri)) {
    return { kind: 'fatal', message: 'The app asked to return to an address it did not register.' };
  }
  const fail = (error: string, description: string): AuthorizeCheck => ({
    kind: 'redirect_error',
    url: clientRedirect(redirectUri, {
      error,
      error_description: description,
      state: p.state,
      iss: issuer,
    }),
  });
  if (p.response_type !== 'code')
    return fail('unsupported_response_type', 'Only response_type=code is supported.');
  if (!p.code_challenge || p.code_challenge_method !== 'S256') {
    return fail('invalid_request', 'PKCE with code_challenge_method=S256 is required.');
  }
  if (!resourceMatches(p.resource, issuer)) return fail('invalid_target', 'Unknown resource.');
  return {
    kind: 'ok',
    client,
    redirectUri,
    codeChallenge: p.code_challenge,
    scope: grantedScope(p.scope),
    resource: p.resource ?? null,
    state: p.state,
  };
}
