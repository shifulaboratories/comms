import { publicBaseUrlFromRequest } from '@/server/public-url';
import { json, preflight, protectedResourceMetadata } from '@/server/oauth/http';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  return json(protectedResourceMetadata(await publicBaseUrlFromRequest(req)));
}
export const OPTIONS = preflight;
