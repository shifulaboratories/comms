import { SCOPES_SUPPORTED } from '@/lib/oauth';

/**
 * Discovery documents and response helpers for the OAuth endpoints.
 *
 * CORS is open on these: browser-based MCP clients (the MCP Inspector, web
 * IDEs) discover and register from the page. Nothing here relies on cookies.
 */
export const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'authorization, content-type, mcp-protocol-version',
  'access-control-expose-headers': 'www-authenticate',
};

export function json(body: unknown, status = 200, extra?: Record<string, string>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...CORS, ...extra },
  });
}

export function oauthError(code: string, description: string, status = 400) {
  return json({ error: code, error_description: description }, status);
}

export function preflight() {
  return new Response(null, { status: 204, headers: CORS });
}

export const mcpUrl = (base: string) => `${base}/api/mcp`;
export const resourceMetadataUrl = (base: string) =>
  `${base}/.well-known/oauth-protected-resource/api/mcp`;

/** RFC 9728 protected resource metadata for /api/mcp. */
export function protectedResourceMetadata(base: string) {
  return {
    resource: mcpUrl(base),
    authorization_servers: [base],
    scopes_supported: SCOPES_SUPPORTED,
    bearer_methods_supported: ['header'],
    resource_name: 'Comms',
  };
}

/** RFC 8414 authorization server metadata. */
export function authorizationServerMetadata(base: string) {
  return {
    issuer: base,
    authorization_endpoint: `${base}/oauth/authorize`,
    token_endpoint: `${base}/api/oauth/token`,
    registration_endpoint: `${base}/api/oauth/register`,
    revocation_endpoint: `${base}/api/oauth/revoke`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
    revocation_endpoint_auth_methods_supported: [
      'none',
      'client_secret_post',
      'client_secret_basic',
    ],
    scopes_supported: SCOPES_SUPPORTED,
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
    service_documentation:
      'https://github.com/shifulaboratories/comms#connect-claude-or-any-agent-mcp',
  };
}

/** RFC 6585 429 in OAuth's error shape, with Retry-After. */
export function tooManyRequests(retryAfterSeconds: number) {
  return json(
    { error: 'slow_down', error_description: 'Too many requests. Try again shortly.' },
    429,
    { 'retry-after': String(retryAfterSeconds) },
  );
}
