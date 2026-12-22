import { finishSignIn, type SignInOutcome } from '@comms/plugins';
import { requirePermission } from '@/lib/session';
import { publicBaseUrlFromRequest } from '@/server/public-url';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GoHighLevel or HubSpot sends the admin's browser back here after they approve. */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const base = await publicBaseUrlFromRequest(req);
  let outcome: SignInOutcome = 'failed';
  try {
    const me = await requirePermission('system.admin');
    outcome = await finishSignIn({ state: q.get('state'), code: q.get('code'), userId: me.id });
  } catch {
    // Not signed in here, or not an admin: Settings says so better than we can.
  }
  return new Response(null, {
    status: 303,
    headers: {
      location: `${base}/settings/admin?tab=apps&connect=${outcome}`,
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
    },
  });
}
