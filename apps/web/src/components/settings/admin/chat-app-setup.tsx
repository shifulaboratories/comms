'use client';

import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Download, ExternalLink } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  getChatPeople,
  getChatSetup,
  setChatPerson,
  type ChatPeople,
  type ChatSetup,
} from '@/server/actions/chat-apps';

export const CHAT_APP_IDS = ['slack', 'teams'];

const DOCS = 'https://github.com/shifulaboratories/comms/blob/main/docs/slack-teams.md';

/** What to do in Slack or Azure before the settings below can be filled in. */
export function ChatAppSetup({ appId, teamsAppId }: { appId: string; teamsAppId: string }) {
  const [setup, setSetup] = useState<ChatSetup | null>(null);
  useEffect(() => {
    getChatSetup().then(setSetup, (err: Error) => toast.error(err.message));
  }, []);
  if (!setup) return null;

  const guide = (
    <a href={DOCS} target="_blank" rel="noreferrer" className="text-brand hover:underline">
      Step-by-step guide
    </a>
  );
  return (
    <div className="bg-secondary/40 space-y-2.5 rounded-lg border p-3 text-[12.5px] leading-relaxed">
      {appId === 'slack' ? (
        <>
          <p>
            Create your own Slack app with everything filled in, install it to your workspace, then
            paste its tokens below. {guide}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button asChild size="sm" variant="outline">
              <a href={setup.slackSocketUrl} target="_blank" rel="noreferrer">
                <ExternalLink className="mr-1.5 h-3.5 w-3.5" /> Create Slack app
              </a>
            </Button>
            {setup.slackHttpUrl && (
              <Button asChild size="sm" variant="ghost">
                <a href={setup.slackHttpUrl} target="_blank" rel="noreferrer">
                  Create without Socket Mode
                </a>
              </Button>
            )}
          </div>
        </>
      ) : (
        <>
          <p>
            Create an Azure Bot (single tenant, free tier), then add the app package to your team in
            Teams. {guide}
          </p>
          {setup.teamsEndpoint ? (
            <div>
              <p className="text-muted-foreground">Messaging endpoint for the bot:</p>
              <code className="block select-all break-all font-mono text-[12px]">
                {setup.teamsEndpoint}
              </code>
            </div>
          ) : (
            <p className="text-destructive">
              Teams can only reach Comms at a public https address. Set one under Settings → Admin →
              Config first.
            </p>
          )}
          <Button asChild={Boolean(teamsAppId)} size="sm" variant="outline" disabled={!teamsAppId}>
            {teamsAppId ? (
              <a href={`/api/integrations/teams/package?appId=${encodeURIComponent(teamsAppId)}`}>
                <Download className="mr-1.5 h-3.5 w-3.5" /> Download Teams app
              </a>
            ) : (
              'Enter the App ID to download the Teams app'
            )}
          </Button>
        </>
      )}
    </div>
  );
}

/** Which Comms teammate each Slack or Teams person acts as. */
export function ChatPeopleList({ installationId }: { installationId: string }) {
  const [data, setData] = useState<ChatPeople | null>(null);
  const load = useCallback(() => {
    getChatPeople(installationId).then(setData, (err: Error) => toast.error(err.message));
  }, [installationId]);
  useEffect(load, [load]);
  if (!data) return null;

  return (
    <div className="space-y-2">
      <p className="text-[13px] font-medium">People</p>
      <p className="text-muted-foreground text-[11.5px] leading-snug">
        People are matched to Comms teammates by email the first time they reply. Anyone not linked
        here can read the channel but can’t send or change anything.
      </p>
      {data.people.map((p) => (
        <div key={p.id} className="flex items-center justify-between gap-3">
          <div className="min-w-0 text-[12.5px]">
            <p className="truncate">{p.name ?? 'Unknown'}</p>
            {p.email && <p className="text-muted-foreground truncate text-[11.5px]">{p.email}</p>}
          </div>
          <select
            aria-label={`Comms teammate for ${p.name ?? 'this person'}`}
            value={p.userId ?? ''}
            onChange={async (e) => {
              const r = await setChatPerson(p.id, e.target.value || null);
              if (!r.ok) toast.error(r.error);
              load();
            }}
            className="border-input bg-background h-8 w-44 shrink-0 rounded-md border px-2 text-[12.5px]"
          >
            <option value="">Not linked</option>
            {data.teammates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </div>
      ))}
    </div>
  );
}
