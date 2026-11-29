import { isAiConfigured } from '@comms/ai';
import { requirePermissionPage } from '@/lib/session';
import { getAutopilotConfig } from '@/server/actions/autopilot';
import { AutopilotSettings } from '@/components/settings/autopilot-settings';

export const dynamic = 'force-dynamic';

export default async function AutopilotSettingsPage() {
  await requirePermissionPage('automations.manage');
  const [config, aiConfigured] = await Promise.all([getAutopilotConfig(), isAiConfigured()]);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold">Autopilot</h2>
        <p className="text-muted-foreground text-sm">
          Let the AI answer routine questions, one topic at a time, and decide per topic whether it
          drafts, sends after a delay, or sends right away.
        </p>
      </div>
      <AutopilotSettings initial={config} aiConfigured={aiConfigured} />
    </div>
  );
}
