import Link from 'next/link';
import { eq, invites } from '@comms/db';
import { db } from '@/server/db';
import { getOrgSettings } from '@/server/settings';
import { AuthShell } from '@/components/app/auth-shell';
import { inviteState } from '@/lib/invite-message';
import { JoinForm } from './join-form';

export const dynamic = 'force-dynamic';

/** Where an invite link lands: pick a name and password, and you're in. */
export default async function JoinPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const [invite, org] = await Promise.all([
    db.query.invites.findFirst({ where: eq(invites.token, token) }),
    getOrgSettings(),
  ]);
  const workspace = org.orgName || 'Comms';
  const state = invite ? inviteState(invite) : 'unknown';

  if (!invite || state !== 'pending') {
    // A link pasted from Slack or email often loses its last characters, and an
    // admin can cancel an invite: neither is "expired", so say what happened.
    const copy = {
      accepted: {
        title: 'You’re already set up',
        subtitle:
          'This invite was used to create an account. Sign in with that email and password.',
      },
      revoked: {
        title: 'This invite was cancelled',
        subtitle: 'Ask whoever invited you for a new link.',
      },
      expired: {
        title: 'This invite has expired',
        subtitle: 'Invite links work once, for two weeks. Ask whoever invited you for a new one.',
      },
      unknown: {
        title: 'This invite link doesn’t work',
        subtitle:
          'Check that you copied the whole link, or ask whoever invited you to send it again.',
      },
    }[state === 'pending' ? 'unknown' : state];
    return (
      <AuthShell title={copy.title} subtitle={copy.subtitle}>
        <Link
          href="/login"
          className="bg-primary text-primary-foreground block w-full rounded-md px-4 py-2 text-center text-sm font-medium hover:opacity-90"
        >
          Go to sign in
        </Link>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title={`Join ${workspace}`}
      subtitle="Choose your name and a password. You’ll go straight to the inbox."
    >
      <JoinForm token={token} email={invite.email} />
    </AuthShell>
  );
}
