import { redirect } from 'next/navigation';
import { Check, ShieldCheck } from 'lucide-react';
import { getCurrentDbUser } from '@/lib/session';
import { publicBaseUrl } from '@/server/public-url';
import { checkAuthorizeRequest, type AuthorizeParams } from '@/server/oauth/authorize';
import { decideAuthorization } from '@/server/actions/oauth';
import { AuthShell } from '@/components/app/auth-shell';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { ACCESS_BLURB, ACCESS_LABEL, ACCESS_LEVELS, requestedAccess } from '@/lib/access';

export const dynamic = 'force-dynamic';

const CAN = [
  'Read your inbox, conversations and contacts',
  'Act as you: same permissions, your name and signature',
];

/** The consent screen an AI assistant sends you to when you connect it. */
export default async function AuthorizePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const raw = await searchParams;
  const params: AuthorizeParams = {};
  for (const [k, v] of Object.entries(raw))
    if (typeof v === 'string') (params as Record<string, string>)[k] = v;

  const issuer = await publicBaseUrl();
  const check = await checkAuthorizeRequest(params, issuer);

  if (check.kind === 'fatal') {
    return (
      <AuthShell title="Can't connect this app" subtitle={check.message}>
        <p className="text-muted-foreground text-center text-[13px]">
          Try connecting again from the app. If it keeps happening, remove the connector there and
          add it again.
        </p>
      </AuthShell>
    );
  }
  if (check.kind === 'redirect_error') redirect(check.url);

  const me = await getCurrentDbUser();
  if (!me) {
    const here =
      '/oauth/authorize?' + new URLSearchParams(params as Record<string, string>).toString();
    redirect('/login?next=' + encodeURIComponent(here));
  }

  const host = (() => {
    try {
      return new URL(check.redirectUri).host || check.redirectUri;
    } catch {
      return check.redirectUri;
    }
  })();

  return (
    <AuthShell
      title={`Connect ${check.client.name} to Comms`}
      subtitle={`Signed in as ${me.name ?? me.email}`}
    >
      <Card className="shadow-lg">
        <CardContent className="space-y-5 pt-5">
          <div className="bg-secondary/40 flex items-start gap-3 rounded-xl border p-3.5">
            <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0" />
            <p className="text-[13.5px] leading-relaxed">
              <span className="font-medium">{check.client.name}</span> wants to use Comms on your
              behalf.
            </p>
          </div>
          <ul className="space-y-2.5">
            {CAN.map((c) => (
              <li key={c} className="flex items-start gap-2.5 text-[13.5px]">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                {c}
              </li>
            ))}
          </ul>
          <form action={decideAuthorization} className="space-y-3">
            {Object.entries(params).map(([k, v]) => (
              <input key={k} type="hidden" name={k} value={v} />
            ))}
            <fieldset className="space-y-1.5">
              <legend className="mb-1.5 text-[12.5px] font-medium">What it can do</legend>
              {ACCESS_LEVELS.map((a) => (
                <label
                  key={a}
                  className="has-[:checked]:border-foreground has-[:checked]:bg-secondary/40 flex cursor-pointer items-start gap-2.5 rounded-lg border p-2.5"
                >
                  <input
                    type="radio"
                    name="access"
                    value={a}
                    defaultChecked={a === (requestedAccess(params.scope) ?? 'full')}
                    className="mt-1"
                  />
                  <span>
                    <span className="block text-[13px] font-medium">{ACCESS_LABEL[a]}</span>
                    <span className="text-muted-foreground block text-[12px]">
                      {ACCESS_BLURB[a]}
                    </span>
                  </span>
                </label>
              ))}
            </fieldset>
            <div className="grid grid-cols-2 gap-2">
              <Button type="submit" name="decision" value="deny" variant="outline">
                Cancel
              </Button>
              <Button type="submit" name="decision" value="allow" autoFocus>
                Allow
              </Button>
            </div>
          </form>
          <p className="text-muted-foreground text-center text-[11.5px]">
            You&apos;ll return to {host}. Change its access or disconnect any time in Settings → API
            &amp; MCP.
          </p>
        </CardContent>
      </Card>
    </AuthShell>
  );
}
