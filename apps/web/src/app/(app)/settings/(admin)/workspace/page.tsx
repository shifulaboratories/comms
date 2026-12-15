import { requirePermissionPage } from '@/lib/session';
import { getOrgSettings, getSetting, localCacheEnabled } from '@/server/settings';
import { LocalCacheSettings } from '@/components/settings/local-cache-settings';
import { signaturesEnabled } from '@/server/signature';
import { getSplitInboxState } from '@/server/actions/views';
import { GeneralForm } from '@/components/settings/general-form';
import { SlaForm } from '@/components/settings/sla-form';
import { AssignmentRulesForm } from '@/components/settings/assignment-rules-form';
import type { AssignmentSettings, SlaSettings } from '@comms/core/sla-policy';
import { SignatureSettings } from '@/components/settings/signature-settings';
import { SplitInboxSettings } from '@/components/settings/split-inbox-settings';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { OptionalFeaturesSettings } from '@/components/settings/optional-features';
import { getTranscriptionSettings } from '@/server/actions/features';
import { OPTIONAL_FEATURES, getOptionalFeatures } from '@comms/db';
import { db } from '@/server/db';

export const dynamic = 'force-dynamic';

export default async function WorkspaceSettingsPage() {
  await requirePermissionPage('workspace.manage');
  const org = await getOrgSettings();
  const sla = (await getSetting<SlaSettings>('sla')) ?? {};
  const assignment = (await getSetting<AssignmentSettings>('assignment')) ?? {};
  const sigEnabled = await signaturesEnabled();
  const splitState = await getSplitInboxState();
  const [features, transcription, localCache] = await Promise.all([
    getOptionalFeatures(db),
    getTranscriptionSettings(),
    localCacheEnabled(),
  ]);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold">Workspace</h2>
        <p className="text-muted-foreground text-sm">
          Settings that apply to everyone on this workspace.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Name</CardTitle>
        </CardHeader>
        <CardContent>
          <GeneralForm orgName={org.orgName ?? 'Comms'} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Optional features</CardTitle>
        </CardHeader>
        <CardContent>
          <OptionalFeaturesSettings
            catalogue={OPTIONAL_FEATURES}
            state={features}
            transcription={transcription}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Speed and privacy</CardTitle>
        </CardHeader>
        <CardContent>
          <LocalCacheSettings enabled={localCache} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Split inbox</CardTitle>
        </CardHeader>
        <CardContent>
          <SplitInboxSettings state={splitState} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Signatures</CardTitle>
        </CardHeader>
        <CardContent>
          <SignatureSettings enabled={sigEnabled} />
          <p className="text-muted-foreground mt-3 border-t pt-3 text-xs">
            People write their personal signature under Settings → Profile; each inbox's fallback
            signature lives under Settings → Inboxes.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Service-level targets (SLA)</CardTitle>
        </CardHeader>
        <CardContent>
          <SlaForm sla={sla} policies={features.slaPolicies} />
        </CardContent>
      </Card>

      {features.assignmentRules && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Assignment rules</CardTitle>
          </CardHeader>
          <CardContent>
            <AssignmentRulesForm settings={assignment} />
          </CardContent>
        </Card>
      )}
    </div>
  );
}
