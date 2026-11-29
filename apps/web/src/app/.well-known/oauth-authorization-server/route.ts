import { publicBaseUrlFromRequest } from '@/server/public-url';
import { authorizationServerMetadata, json, preflight } from '@/server/oauth/http';

export const dynamic = 'force-dynamic';

export function GET(req: Request) {
  return json(authorizationServerMetadata(publicBaseUrlFromRequest(req)));
}
export const OPTIONS = preflight;
