import { getOptionalFeatures, resolvePreferences } from '@comms/db';
import { db } from '@/server/db';
import { AssignmentAvailability } from '@/components/settings/assignment-availability';
import { requireDbUser } from '@/lib/session';
import { AppearanceForm } from '@/components/settings/appearance-form';
import { NotificationPreferences } from '@/components/settings/notification-preferences';
import { TimeZoneForm } from '@/components/settings/time-zone-form';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

export const dynamic = 'force-dynamic';

export default async function PreferencesSettingsPage() {
  const me = await requireDbUser();
  const prefs = resolvePreferences(me.preferences);
  const { assignmentRules } = await getOptionalFeatures(db);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold">Preferences</h2>
        <p className="text-muted-foreground text-sm">
          How Comms looks and when it interrupts you. These apply to your account only.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Appearance</CardTitle>
        </CardHeader>
        <CardContent>
          <AppearanceForm />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Time zone</CardTitle>
        </CardHeader>
        <CardContent>
          <TimeZoneForm current={me.preferences?.timeZone ?? null} />
        </CardContent>
      </Card>

      {assignmentRules && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Assignments</CardTitle>
          </CardHeader>
          <CardContent>
            <AssignmentAvailability available={prefs.availableForAssignment} />
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Notifications</CardTitle>
        </CardHeader>
        <CardContent>
          <NotificationPreferences
            notifyMentions={prefs.notifyMentions}
            notificationSound={prefs.notificationSound}
          />
        </CardContent>
      </Card>
    </div>
  );
}
