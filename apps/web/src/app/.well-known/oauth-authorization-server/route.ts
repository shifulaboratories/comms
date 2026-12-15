import { publicBaseUrlFromRequest } from '@/server/public-url';
import { authorizationServerMetadata, json, preflight } from '@/server/oauth/http';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  return json(authorizationServerMetadata(await publicBaseUrlFromRequest(req)));
}
export const OPTIONS = preflight;
