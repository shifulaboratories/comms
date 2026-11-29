import { publicBaseUrlFromRequest } from '@/server/public-url';
import { json, preflight, protectedResourceMetadata } from '@/server/oauth/http';

export const dynamic = 'force-dynamic';

export function GET(req: Request) {
  return json(protectedResourceMetadata(publicBaseUrlFromRequest(req)));
}
export const OPTIONS = preflight;
