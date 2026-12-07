import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { listInboxes } from '@/server/queries';
import { readLocalBlueBubbles } from '@/server/local-bluebubbles';
import { BlueBubblesWizard } from '@/components/settings/bluebubbles-wizard';
import { LocalBlueBubblesCard } from '@/components/settings/local-bluebubbles-card';

export const dynamic = 'force-dynamic';

export default async function BlueBubblesSetupPage() {
  const inboxes = await listInboxes();
  const hasExisting = inboxes.some((i) => i.connections.length > 0);

  // Running inside the Comms Mac app with BlueBubbles on the same machine:
  // offer one click, unless that server is already connected.
  const local = readLocalBlueBubbles();
  const localAlreadyConnected =
    local !== null &&
    inboxes.some((i) => i.connections.some((c) => c.serverUrl === local.serverUrl));
  // Once connected, keep showing the finished card: connecting refreshes this
  // page, and swapping "You're live" for the manual wizard looked like a failure.
  const showLocal = local !== null;

  return (
    <div className="space-y-5">
      <Link
        href="/settings/inboxes"
        className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 text-[12.5px] transition-colors"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        Back to channels
      </Link>

      <div>
        <h2 className="text-lg font-semibold tracking-[-0.01em]">Connect your iMessage</h2>
        <p className="text-muted-foreground mt-1 text-sm leading-relaxed">
          {localAlreadyConnected
            ? 'The iMessage on this Mac is connected.'
            : showLocal
              ? 'Everything is set up on this Mac already. One click and your messages start flowing in.'
              : "Six short steps, about fifteen minutes. Most of it happens on the Mac you'll leave running — you can close this page and come back; we'll remember where you were."}
        </p>
      </div>

      {showLocal ? (
        <>
          <LocalBlueBubblesCard serverUrl={local.serverUrl} connected={localAlreadyConnected} />
          <details className="text-muted-foreground text-[12.5px]">
            <summary className="cursor-pointer">
              Connect a BlueBubbles on a different Mac instead
            </summary>
            <div className="mt-3">
              <BlueBubblesWizard hasExisting={hasExisting} />
            </div>
          </details>
        </>
      ) : (
        <BlueBubblesWizard hasExisting={hasExisting} />
      )}
    </div>
  );
}
