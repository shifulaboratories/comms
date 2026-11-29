import 'server-only';
import { sql } from '@comms/db';

type SQL = ReturnType<typeof sql>;
import { db } from '@/server/db';
import { getSetting } from '@/server/settings';
import { percentile } from '@/lib/report-math';

/**
 * Team reporting: how fast the team answers, how much arrives, and how much
 * of the answering the AI did.
 *
 * Everything is computed from the timeline at read time — no counters to
 * drift, nothing for the worker to maintain, and it works for history that
 * predates the feature being switched on (except AI attribution, which is
 * only recorded on replies sent since).
 */

export interface ReportInput {
  /** How many days back from now. */
  days: number;
  inboxId?: string | null;
}

export interface ResponseStats {
  /** Customer messages that started a wait (a reply was owed). */
  asks: number;
  answered: number;
  medianSeconds: number | null;
  p90Seconds: number | null;
  averageSeconds: number | null;
}

export interface AgentRow {
  userId: string;
  name: string;
  replies: number;
  aiAssisted: number;
  medianReplySeconds: number | null;
  closed: number;
}

export interface DayRow {
  day: string;
  inbound: number;
  replies: number;
  aiAssisted: number;
}

export interface Report {
  range: { from: string; to: string; days: number; timeZone: string };
  volume: {
    inbound: number;
    replies: number;
    autoReplies: number;
    campaignMessages: number;
    newConversations: number;
    closedConversations: number;
  };
  firstResponse: ResponseStats;
  everyResponse: ResponseStats;
  sla: { tracked: number; breached: number };
  csat: { responses: number; average: number | null };
  ai: {
    replies: number;
    /** Replies that started from an AI draft, rewrite or completion. */
    assisted: number;
    /** Sent exactly as the AI wrote them. */
    untouched: number;
    /** Sent by an AI agent (MCP / API) with no human in between. */
    agent: number;
    /** Share of all reply words that were the AI's, 0–1. */
    wordShare: number;
    byKind: Record<string, number>;
    /** Conversations the AI triaged (topic, sentiment, tags) in the range. */
    triaged: number;
  };
  agents: AgentRow[];
  daily: DayRow[];
}

type Row = Record<string, unknown>;

async function rows(query: SQL): Promise<Row[]> {
  const res = await db.execute(query);
  return ((res as unknown as { rows?: Row[] }).rows ?? []) as Row[];
}

const num = (v: unknown): number => (v == null ? 0 : Number(v));

/** A real reply to a customer: an agent (or the Mac itself) speaking, not a note or a tapback. */
const REPLY = sql`m.direction = 'outbound' and m.author_type in ('agent', 'external') and m.is_private_note = false and m.reaction_type is null and m.status <> 'failed'`;
/** The same, minus campaign blasts — those are not answers to anyone. */
const ANSWER = sql`${REPLY} and (m.metadata ->> 'campaignId') is null`;

async function responseStats(
  from: Date,
  inboxFilter: SQL,
  firstOnly: boolean,
): Promise<{ stats: ResponseStats; perAgent: Map<string, number[]> }> {
  /**
   * An "ask" is a customer message that starts a wait: the first inbound
   * message after an outbound one (or the first ever). A burst of five texts
   * is one ask, answered by the first agent reply after it. With `firstOnly`,
   * only each conversation's very first ask counts — first response time.
   */
  const result = await rows(sql`
    with ordered as (
      select m.id, m.conversation_id, m.created_at, m.direction,
             lag(m.direction) over (partition by m.conversation_id order by m.created_at) as prev_dir,
             row_number() over (partition by m.conversation_id order by m.created_at) as n
      from messages m
      join conversations c on c.id = m.conversation_id
      where m.is_private_note = false
        and m.reaction_type is null
        and m.author_type in ('contact', 'agent', 'external')
        -- Only threads that moved in the window, but their whole history, so
        -- "first ask" and "previous message" stay true across the boundary.
        and c.last_message_at >= ${from}
        ${inboxFilter}
    ),
    asks as (
      select o.conversation_id, o.created_at
      from ordered o
      where o.direction = 'inbound'
        and (o.prev_dir is null or o.prev_dir = 'outbound')
        and o.created_at >= ${from}
        ${firstOnly ? sql`and o.n = 1` : sql``}
    )
    select a.created_at as asked_at,
           r.created_at as replied_at,
           r.author_user_id,
           extract(epoch from (r.created_at - a.created_at)) as seconds
    from asks a
    left join lateral (
      select m.created_at, m.author_user_id
      from messages m
      where m.conversation_id = a.conversation_id
        and m.created_at > a.created_at
        and ${ANSWER}
      order by m.created_at
      limit 1
    ) r on true
  `);

  const waits: number[] = [];
  const perAgent = new Map<string, number[]>();
  for (const r of result) {
    if (r.seconds == null) continue;
    const s = Number(r.seconds);
    waits.push(s);
    const uid = r.author_user_id as string | null;
    if (uid) perAgent.set(uid, [...(perAgent.get(uid) ?? []), s]);
  }
  return {
    stats: {
      asks: result.length,
      answered: waits.length,
      medianSeconds: percentile(waits, 0.5),
      p90Seconds: percentile(waits, 0.9),
      averageSeconds: waits.length
        ? Math.round(waits.reduce((a, b) => a + b, 0) / waits.length)
        : null,
    },
    perAgent,
  };
}

export async function buildReport(input: ReportInput): Promise<Report> {
  const days = Math.min(Math.max(Math.round(input.days), 1), 365);
  const to = new Date();
  const from = new Date(to.getTime() - days * 24 * 3600_000);
  const hours = (await getSetting<{ timezone?: string }>('business_hours')) ?? {};
  const timeZone = hours.timezone || 'UTC';
  const inboxFilter = input.inboxId ? sql`and c.inbox_id = ${input.inboxId}` : sql``;

  const [volumeRow] = await rows(sql`
    select
      count(*) filter (where m.direction = 'inbound' and m.author_type = 'contact' and m.reaction_type is null) as inbound,
      count(*) filter (where ${ANSWER}) as replies,
      count(*) filter (where m.author_type = 'system' and m.direction = 'outbound' and (m.metadata ->> 'autoReply') is not null) as auto_replies,
      count(*) filter (where ${REPLY} and (m.metadata ->> 'campaignId') is not null) as campaign_messages,
      count(*) filter (where ${ANSWER} and m.metadata ? 'ai') as ai_assisted,
      count(*) filter (where ${ANSWER} and (m.metadata -> 'ai' ->> 'edited') = 'false') as ai_untouched,
      count(*) filter (where ${ANSWER} and (m.metadata -> 'ai' ->> 'kind') = 'agent') as ai_agent,
      coalesce(sum((m.metadata -> 'ai' ->> 'share')::float) filter (where ${ANSWER} and m.metadata ? 'ai'), 0) as ai_share_sum
    from messages m
    join conversations c on c.id = m.conversation_id
    where m.created_at >= ${from} ${inboxFilter}
  `);

  const kindRows = await rows(sql`
    select m.metadata -> 'ai' ->> 'kind' as kind, count(*) as n
    from messages m
    join conversations c on c.id = m.conversation_id
    where m.created_at >= ${from} and ${ANSWER} and m.metadata ? 'ai' ${inboxFilter}
    group by 1
  `);

  const [convRow] = await rows(sql`
    select
      count(*) filter (where c.created_at >= ${from}) as created,
      count(*) filter (where c.closed_at >= ${from}) as closed,
      count(*) filter (where c.first_response_due_at >= ${from}) as sla_tracked,
      count(*) filter (where c.first_response_due_at >= ${from} and c.sla_breached_at is not null) as sla_breached,
      count(*) filter (where c.closed_at >= ${from} and c.csat_score is not null) as csat_n,
      avg(c.csat_score) filter (where c.closed_at >= ${from} and c.csat_score is not null) as csat_avg,
      count(*) filter (where (c.metadata -> 'ai' ->> 'at')::timestamptz >= ${from}) as triaged
    from conversations c
    where true ${inboxFilter}
  `);

  const [first, every] = await Promise.all([
    responseStats(from, inboxFilter, true),
    responseStats(from, inboxFilter, false),
  ]);

  const agentRows = await rows(sql`
    select u.id, coalesce(u.name, u.email) as name,
      count(m.id) filter (where ${ANSWER}) as replies,
      count(m.id) filter (where ${ANSWER} and m.metadata ? 'ai') as ai_assisted
    from users u
    left join messages m on m.author_user_id = u.id and m.created_at >= ${from}
    left join conversations c on c.id = m.conversation_id
    where true ${inboxFilter}
    group by u.id, u.name, u.email
  `);
  // Closed is a conversation attribute; attribute it to the assignee at close.
  const closedRows = await rows(sql`
    select c.assignee_id as id, count(*) as closed
    from conversations c
    where c.closed_at >= ${from} and c.assignee_id is not null ${inboxFilter}
    group by c.assignee_id
  `);
  const closedBy = new Map(closedRows.map((r) => [r.id as string, num(r.closed)]));

  const agents: AgentRow[] = agentRows
    .map((r) => ({
      userId: r.id as string,
      name: (r.name as string) ?? 'Unknown',
      replies: num(r.replies),
      aiAssisted: num(r.ai_assisted),
      medianReplySeconds: percentile(every.perAgent.get(r.id as string) ?? [], 0.5),
      closed: closedBy.get(r.id as string) ?? 0,
    }))
    .filter((a) => a.replies > 0 || a.closed > 0)
    .sort((a, b) => b.replies - a.replies);

  const dailyRows = await rows(sql`
    with days as (
      select generate_series(
        date_trunc('day', ${from}::timestamptz at time zone ${timeZone}),
        date_trunc('day', now() at time zone ${timeZone}),
        interval '1 day'
      ) as day
    ),
    counts as (
      select date_trunc('day', m.created_at at time zone ${timeZone}) as day,
        count(*) filter (where m.direction = 'inbound' and m.author_type = 'contact' and m.reaction_type is null) as inbound,
        count(*) filter (where ${ANSWER}) as replies,
        count(*) filter (where ${ANSWER} and m.metadata ? 'ai') as ai_assisted
      from messages m
      join conversations c on c.id = m.conversation_id
      where m.created_at >= ${from} ${inboxFilter}
      group by 1
    )
    select to_char(d.day, 'YYYY-MM-DD') as day,
      coalesce(c.inbound, 0) as inbound,
      coalesce(c.replies, 0) as replies,
      coalesce(c.ai_assisted, 0) as ai_assisted
    from days d left join counts c on c.day = d.day
    order by d.day
  `);

  const replies = num(volumeRow?.replies);
  return {
    range: { from: from.toISOString(), to: to.toISOString(), days, timeZone },
    volume: {
      inbound: num(volumeRow?.inbound),
      replies,
      autoReplies: num(volumeRow?.auto_replies),
      campaignMessages: num(volumeRow?.campaign_messages),
      newConversations: num(convRow?.created),
      closedConversations: num(convRow?.closed),
    },
    firstResponse: first.stats,
    everyResponse: every.stats,
    sla: { tracked: num(convRow?.sla_tracked), breached: num(convRow?.sla_breached) },
    csat: {
      responses: num(convRow?.csat_n),
      average: convRow?.csat_avg == null ? null : Math.round(Number(convRow.csat_avg) * 10) / 10,
    },
    ai: {
      replies,
      assisted: num(volumeRow?.ai_assisted),
      untouched: num(volumeRow?.ai_untouched),
      agent: num(volumeRow?.ai_agent),
      wordShare: replies ? Math.min(1, num(volumeRow?.ai_share_sum) / replies) : 0,
      byKind: Object.fromEntries(kindRows.map((r) => [String(r.kind), num(r.n)])),
      triaged: num(convRow?.triaged),
    },
    agents,
    daily: dailyRows.map((r) => ({
      day: r.day as string,
      inbound: num(r.inbound),
      replies: num(r.replies),
      aiAssisted: num(r.ai_assisted),
    })),
  };
}
