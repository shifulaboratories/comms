import { can, getCurrentDbUser } from '@/lib/session';
import { teamsPackage } from '@/server/chat/teams-package';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Download the Teams app package for one bot: /api/integrations/teams/package?appId=… */
export async function GET(req: Request) {
  const user = await getCurrentDbUser();
  if (!user || !can(user, 'system.admin')) return new Response('Forbidden', { status: 403 });
  const appId = new URL(req.url).searchParams.get('appId')?.trim().toLowerCase() ?? '';
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(appId)) {
    return new Response('Enter the Microsoft App ID first.', { status: 400 });
  }
  return new Response(new Uint8Array(await teamsPackage(appId)), {
    headers: {
      'content-type': 'application/zip',
      'content-disposition': 'attachment; filename="comms-teams-app.zip"',
    },
  });
}
