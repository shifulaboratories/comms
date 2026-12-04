'use client';

import type { ComponentProps } from 'react';
import { ThreadShell } from '@/components/inbox/thread-shell';
import { TicketPanel } from '@/components/inbox/ticket-panel';
import { ConversationHeader } from '@/components/inbox/conversation-header';
import { DetailsPane } from '@/components/inbox/details-pane';
import { InstantIntro } from '@/components/inbox/instant-intro';
import { NudgeBanner, type NudgeData } from '@/components/inbox/nudge-banner';
import { DetailsPaneShell } from '@/components/app/mobile-shell';

type DetailsProps = ComponentProps<typeof DetailsPane>;

/**
 * Everything the conversation screen draws, as plain data.
 *
 * The server builds it for a page render, and the same object comes back
 * from `fetchThreadPage` and out of the browser's local copy, so a thread
 * can be drawn without asking the server for a page at all.
 */
export interface ThreadPageData {
  conversationId: string;
  number: number;
  name: string;
  status: string;
  muted: boolean;
  pinned: boolean;
  nudge: NudgeData | null;
  shell: Omit<ComponentProps<typeof ThreadShell>, 'conversationId' | 'title' | 'onSent'>;
  gallery: DetailsProps['gallery'];
  schedule: DetailsProps['schedule'];
  intro: ComponentProps<typeof InstantIntro> | null;
  ticket: ComponentProps<typeof TicketPanel>;
}

export function ThreadView({ data }: { data: ThreadPageData }) {
  return (
    <div className="flex h-full min-h-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col">
        <ConversationHeader
          conversationId={data.conversationId}
          number={data.number}
          name={data.name}
          status={data.status}
          muted={data.muted}
          pinned={data.pinned}
        />
        {data.nudge && <NudgeBanner conversationId={data.conversationId} nudge={data.nudge} />}
        <ThreadShell conversationId={data.conversationId} title={data.name} {...data.shell} />
      </div>
      <DetailsPaneShell>
        <DetailsPane
          gallery={data.gallery}
          schedule={data.schedule}
          details={
            <>
              {data.intro && <InstantIntro {...data.intro} />}
              <TicketPanel {...data.ticket} />
            </>
          }
        />
      </DetailsPaneShell>
    </div>
  );
}
