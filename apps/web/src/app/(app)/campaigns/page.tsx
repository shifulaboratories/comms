import { redirect } from 'next/navigation';
import { getOptionalFeatures } from '@comms/db';
import { can, requireDbUser } from '@/lib/session';
import { db } from '@/server/db';
import { listInboxes, listTags } from '@/server/queries';
import { listCampaigns, listSubscribers } from '@/server/actions/campaigns';
import { CampaignsView } from '@/components/campaigns/campaigns-view';

export const dynamic = 'force-dynamic';

export default async function CampaignsPage() {
  const user = await requireDbUser();
  const features = await getOptionalFeatures(db);
  if (!features.campaigns || !can(user, 'campaigns.manage')) redirect('/inbox');

  const [campaignRows, subscribers, inboxes, tags] = await Promise.all([
    listCampaigns(),
    listSubscribers(),
    listInboxes(),
    listTags(),
  ]);

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-4xl space-y-5 p-6">
        <div>
          <h1 className="type-title text-lg">Campaigns</h1>
          <p className="type-body text-muted-foreground mt-1">
            One message to everyone who said yes. Only subscribed contacts are reached; anyone who
            replies STOP is removed at once, even mid-send. Messages go out between 8am and 9pm
            workspace time, paced so the number is never flagged.
          </p>
        </div>
        <CampaignsView
          campaigns={campaignRows}
          subscribers={subscribers}
          inboxes={inboxes
            .filter((i) => i.connections.length > 0)
            .map((i) => ({ id: i.id, name: i.name }))}
          tags={tags.map((t) => ({ id: t.id, name: t.name }))}
        />
      </div>
    </div>
  );
}
