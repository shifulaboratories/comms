import { redirect } from 'next/navigation';
import { AlertTriangle } from 'lucide-react';
import { logger } from '@comms/core';
import { isSetupCompleted } from '@/server/settings';
import { AuthShell } from '@/components/app/auth-shell';
import { Card, CardContent } from '@/components/ui/card';
import { detectPlatform, explainSetupFailure, type SetupProblem } from '@/lib/setup-problems';
import { SetupForm } from './setup-form';

export const dynamic = 'force-dynamic';

export default async function SetupPage() {
  let problem: SetupProblem | null = null;
  let done = false;
  try {
    done = await isSetupCompleted();
  } catch (err) {
    // The first page anyone sees must never be a blank "Application error":
    // say what's wrong and how to fix it on this platform.
    logger.error({ err }, 'setup page could not reach the database');
    problem = explainSetupFailure(err, detectPlatform(process.env));
  }
  if (done) redirect('/login');

  if (problem) {
    return (
      <AuthShell
        title="Almost there"
        subtitle="Comms is running, but one thing needs fixing first."
      >
        <Card>
          <CardContent className="space-y-3 pt-6 text-[13px] leading-relaxed">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="text-warning mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <p className="font-semibold">{problem.title}</p>
                <p className="text-muted-foreground mt-0.5">{problem.detail}</p>
              </div>
            </div>
            <ol className="list-decimal space-y-1.5 pl-5">
              {problem.fix.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
            <p className="text-muted-foreground text-[12px]">
              Reload this page once it&apos;s fixed.
            </p>
          </CardContent>
        </Card>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title="Welcome to Comms"
      subtitle="Create your admin account to finish setting up your workspace."
      footer="Next, you'll connect your iMessage number."
    >
      {/* Connecting iMessage is always the next step: one click in the Mac app
          when BlueBubbles is found, the guided wizard everywhere else. */}
      <SetupForm next="/settings/inboxes/setup" />
    </AuthShell>
  );
}
