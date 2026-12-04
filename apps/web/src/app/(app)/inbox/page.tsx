import { redirect } from 'next/navigation';
import { resolvePreferences } from '@comms/db';
import { listInboxes } from '@/server/queries';
import { requireDbUser } from '@/lib/session';
import { InboxEmptyState } from '@/components/inbox/inbox-empty-state';

export const dynamic = 'force-dynamic';

export default async function InboxEmptyPage({
  searchParams,
}: {
  searchParams: Promise<{ list?: string }>;
}) {
  const [{ list }, user] = await Promise.all([searchParams, requireDbUser()]);

  /**
   * Fullscreen layout: /inbox with nothing open means "start working", and
   * for these people that is Focus, not a placeholder pane.
   *
   * `?list=1` is the way back — it's what Focus's exit link points at, so
   * leaving Focus doesn't immediately re-enter it. Only the empty state
   * redirects; an actual conversation URL always opens the thread.
   */
  if (list !== '1' && resolvePreferences(user.preferences).inboxLayout === 'fullscreen') {
    redirect('/focus');
  }

  const inboxes = await listInboxes();
  const hasConnection = inboxes.some((i) => i.connections.length > 0);

  return <InboxEmptyState hasConnection={hasConnection} />;
}
