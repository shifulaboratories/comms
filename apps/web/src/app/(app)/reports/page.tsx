import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getOptionalFeatures } from '@comms/db';
import { can, requireDbUser } from '@/lib/session';
import { db } from '@/server/db';
import { listInboxes } from '@/server/queries';
import { buildReport } from '@/server/reports';
import { formatDuration, formatPercent } from '@/lib/report-math';
import { DailyChart } from '@/components/reports/daily-chart';
import { cn } from '@/lib/utils';

export const dynamic = 'force-dynamic';

const RANGES = [7, 30, 90] as const;

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ days?: string; inbox?: string }>;
}) {
  const user = await requireDbUser();
  const features = await getOptionalFeatures(db);
  if (!features.reports || !can(user, 'reports.view')) redirect('/inbox');

  const sp = await searchParams;
  const days = RANGES.includes(Number(sp.days) as (typeof RANGES)[number]) ? Number(sp.days) : 30;
  const inboxId = sp.inbox || null;
  const [report, inboxes] = await Promise.all([buildReport({ days, inboxId }), listInboxes()]);

  const href = (p: { days?: number; inbox?: string | null }) => {
    const q = new URLSearchParams();
    q.set('days', String(p.days ?? days));
    const ib = p.inbox === undefined ? inboxId : p.inbox;
    if (ib) q.set('inbox', ib);
    return `/reports?${q.toString()}`;
  };

  const { ai, volume, firstResponse, everyResponse } = report;

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-5xl space-y-6 p-6">
        <div>
          <h1 className="type-title text-lg">Reports</h1>
          <p className="type-body text-muted-foreground mt-1">
            How fast the team answers, how much comes in, and how much of the answering the AI did.
            Times are wall-clock, in {report.range.timeZone}.
          </p>
        </div>

        {/* Filters, one row, above everything they change. */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-md border p-0.5">
            {RANGES.map((d) => (
              <Link
                key={d}
                href={href({ days: d })}
                className={cn(
                  'rounded px-2.5 py-1 text-xs',
                  d === days
                    ? 'bg-accent font-medium'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {d} days
              </Link>
            ))}
          </div>
          {inboxes.length > 1 && (
            <div className="flex flex-wrap rounded-md border p-0.5">
              <Link
                href={href({ inbox: null })}
                className={cn(
                  'rounded px-2.5 py-1 text-xs',
                  !inboxId
                    ? 'bg-accent font-medium'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                All inboxes
              </Link>
              {inboxes.map((i) => (
                <Link
                  key={i.id}
                  href={href({ inbox: i.id })}
                  className={cn(
                    'rounded px-2.5 py-1 text-xs',
                    inboxId === i.id
                      ? 'bg-accent font-medium'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {i.name}
                </Link>
              ))}
            </div>
          )}
        </div>

        <section className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat
            label="First response, median"
            value={formatDuration(firstResponse.medianSeconds)}
            hint={`90th percentile ${formatDuration(firstResponse.p90Seconds)} · ${firstResponse.answered} of ${firstResponse.asks} new threads answered`}
          />
          <Stat
            label="Reply time, median"
            value={formatDuration(everyResponse.medianSeconds)}
            hint={`90th percentile ${formatDuration(everyResponse.p90Seconds)} · ${everyResponse.answered} of ${everyResponse.asks} waits answered`}
          />
          <Stat
            label="AI-assisted replies"
            value={formatPercent(ai.assisted, ai.replies)}
            hint={`${ai.assisted} of ${ai.replies} replies · ${ai.untouched} sent unedited`}
          />
          <Stat
            label="AI share of words"
            value={ai.replies ? `${Math.round(ai.wordShare * 100)}%` : '—'}
            hint="Of every word the team sent, how many the AI wrote"
          />
        </section>

        <section className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat
            label="Messages in"
            value={volume.inbound.toLocaleString()}
            hint={`${volume.newConversations} new conversations`}
          />
          <Stat
            label="Replies sent"
            value={volume.replies.toLocaleString()}
            hint={`${volume.closedConversations} conversations closed`}
          />
          <Stat
            label="SLA met"
            value={
              report.sla.tracked
                ? formatPercent(report.sla.tracked - report.sla.breached, report.sla.tracked)
                : '—'
            }
            hint={
              report.sla.tracked
                ? `${report.sla.breached} of ${report.sla.tracked} breached`
                : 'No SLA targets set in this range'
            }
          />
          <Stat
            label="CSAT"
            value={report.csat.average != null ? `${report.csat.average} / 5` : '—'}
            hint={`${report.csat.responses} ratings`}
          />
        </section>

        <section className="rounded-lg border p-4">
          <h2 className="text-sm font-medium">Replies per day</h2>
          <p className="text-muted-foreground mb-3 text-xs">
            Each bar is one day’s replies, split by whether they started from the AI.
          </p>
          <DailyChart days={report.daily} />
        </section>

        <section className="rounded-lg border p-4">
          <h2 className="text-sm font-medium">What the AI did</h2>
          <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-2 text-sm md:grid-cols-3">
            <Line label="Suggested replies sent" value={ai.byKind.draft ?? 0} />
            <Line label="Agent drafts improved" value={ai.byKind.improve ?? 0} />
            <Line label="Autocompletes accepted" value={ai.byKind.complete ?? 0} />
            <Line label="Sent by AI agents (MCP)" value={ai.agent} />
            <Line label="Automation auto-replies" value={volume.autoReplies} />
            <Line label="Conversations triaged" value={ai.triaged} />
          </dl>
          <p className="text-muted-foreground mt-3 text-xs">
            AI attribution is recorded on replies sent since this version; older replies count as
            human-written.
          </p>
        </section>

        <section className="rounded-lg border">
          <h2 className="px-4 pt-4 text-sm font-medium">By teammate</h2>
          {report.agents.length === 0 ? (
            <p className="text-muted-foreground p-4 text-sm">No replies in this range.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="mt-2 w-full text-sm">
                <thead>
                  <tr className="text-muted-foreground border-b text-left text-xs">
                    <th className="px-4 py-2 font-normal">Teammate</th>
                    <th className="px-4 py-2 text-right font-normal">Replies</th>
                    <th className="px-4 py-2 text-right font-normal">Median reply time</th>
                    <th className="px-4 py-2 text-right font-normal">AI-assisted</th>
                    <th className="px-4 py-2 text-right font-normal">Closed</th>
                  </tr>
                </thead>
                <tbody>
                  {report.agents.map((a) => (
                    <tr key={a.userId} className="border-b last:border-0">
                      <td className="px-4 py-2">{a.name}</td>
                      <td className="px-4 py-2 text-right tabular-nums">{a.replies}</td>
                      <td className="px-4 py-2 text-right tabular-nums">
                        {formatDuration(a.medianReplySeconds)}
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums">
                        {formatPercent(a.aiAssisted, a.replies)}
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums">{a.closed}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-lg border p-3">
      <p className="text-muted-foreground text-xs">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
      {hint && <p className="text-muted-foreground mt-1 text-xs">{hint}</p>}
    </div>
  );
}

function Line({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="tabular-nums">{value.toLocaleString()}</dd>
    </div>
  );
}
