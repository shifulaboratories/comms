import {
  getDb,
  eq,
  and,
  inArray,
  count,
  asc,
  isNotNull,
  getOptionalFeatures,
  resolvePreferences,
} from '@comms/db';
import { conversations, users, inboxes, messages, notifications, appSettings } from '@comms/db';
import { getRedis, publishEvent, logger, pickAssignee, type AssignmentSettings } from '@comms/core';

const log = logger.child({ module: 'assign' });

type Strategy = 'round_robin' | 'least_busy';

/** Active agents who can receive assignments, in a stable order for round-robin. */
async function activeAgents() {
  const db = getDb();
  const rows = await db.query.users.findMany({
    where: eq(users.status, 'active'),
    columns: { id: true, name: true, preferences: true },
    orderBy: [asc(users.id)],
  });
  return rows.map((u) => ({
    id: u.id,
    name: u.name,
    available: resolvePreferences(u.preferences).availableForAssignment,
  }));
}

/** How many open conversations each person owns right now. */
async function openLoads(): Promise<Map<string, number>> {
  const rows = await getDb()
    .select({ assigneeId: conversations.assigneeId, n: count() })
    .from(conversations)
    .where(
      and(
        isNotNull(conversations.assigneeId),
        inArray(conversations.status, ['open', 'pending', 'snoozed']),
      ),
    )
    .groupBy(conversations.assigneeId);
  return new Map(rows.map((r) => [r.assigneeId!, Number(r.n)]));
}

async function assignmentSettings(): Promise<AssignmentSettings> {
  const row = await getDb().query.appSettings.findFirst({
    where: eq(appSettings.key, 'assignment'),
  });
  return (row?.value as AssignmentSettings | undefined) ?? {};
}

async function pickAgent(
  inboxId: string,
  strategy: Strategy,
  opts: { exclude?: string[] } = {},
): Promise<{ id: string; name: string | null } | null> {
  const agents = await activeAgents();
  if (agents.length === 0) return null;

  const { assignmentRules } = await getOptionalFeatures(getDb());
  const rules = assignmentRules ? await assignmentSettings() : {};
  const needLoads = strategy === 'least_busy' || Boolean(rules.maxOpenPerAgent);

  return pickAssignee({
    // Without assignment rules everyone active is in the pool, as before.
    agents: assignmentRules ? agents : agents.map((a) => ({ ...a, available: true })),
    strategy,
    loads: needLoads ? await openLoads() : undefined,
    maxOpenPerAgent: rules.maxOpenPerAgent,
    exclude: opts.exclude,
    // Round robin: a monotonic counter per inbox, modulo the roster.
    cursor:
      strategy === 'round_robin'
        ? await getRedis().incr(`comms:assign:rr:${inboxId}:all`)
        : undefined,
  });
}

/**
 * Auto-assign a newly created conversation if the inbox enables it. No-op when
 * disabled, when already assigned, or when there are no active agents.
 */
export async function maybeAutoAssign(conversationId: string, inboxId: string): Promise<void> {
  const db = getDb();
  const inbox = await db.query.inboxes.findFirst({ where: eq(inboxes.id, inboxId) });
  if (!inbox?.settings?.autoAssign) return;

  const conv = await db.query.conversations.findFirst({
    where: eq(conversations.id, conversationId),
    columns: { id: true, assigneeId: true },
  });
  if (!conv || conv.assigneeId) return;

  const agent = await pickAgent(inboxId, inbox.settings.assignStrategy ?? 'round_robin');
  if (!agent) return;

  await db
    .update(conversations)
    .set({ assigneeId: agent.id })
    .where(eq(conversations.id, conversationId));

  await db.insert(messages).values({
    conversationId,
    direction: 'outbound',
    authorType: 'system',
    body: `Auto-assigned to ${agent.name ?? 'an agent'}`,
    status: 'sent',
    sentAt: new Date(),
  });

  await db.insert(notifications).values({
    userId: agent.id,
    type: 'assignment',
    conversationId,
    body: 'A conversation was auto-assigned to you',
  });

  await publishEvent({ type: 'conversation.updated', conversationId, inboxId });
  await publishEvent({ type: 'notification', userId: agent.id });
  log.info({ conversationId, agentId: agent.id }, 'auto-assigned');
}

/**
 * Assignment rules: an SLA breach hands the conversation to someone else who
 * can take it, by the inbox's strategy (least busy when it has none). Leaves
 * it where it is when nobody else is free, which is better than bouncing it.
 */
export async function reassignAfterBreach(
  conversationId: string,
  inboxId: string,
  fromUserId: string,
): Promise<void> {
  const db = getDb();
  const inbox = await db.query.inboxes.findFirst({ where: eq(inboxes.id, inboxId) });
  const agent = await pickAgent(inboxId, inbox?.settings?.assignStrategy ?? 'least_busy', {
    exclude: [fromUserId],
  });
  if (!agent) return;

  // Only move it if nobody re-assigned it while we were choosing.
  const moved = await db
    .update(conversations)
    .set({ assigneeId: agent.id })
    .where(and(eq(conversations.id, conversationId), eq(conversations.assigneeId, fromUserId)))
    .returning({ id: conversations.id });
  if (moved.length === 0) return;

  const from = await db.query.users.findFirst({
    where: eq(users.id, fromUserId),
    columns: { name: true },
  });
  await db.insert(messages).values({
    conversationId,
    direction: 'outbound',
    authorType: 'system',
    body: `SLA breached, reassigned from ${from?.name ?? 'a teammate'} to ${agent.name ?? 'a teammate'}`,
    status: 'sent',
    sentAt: new Date(),
  });
  await db.insert(notifications).values({
    userId: agent.id,
    type: 'assignment',
    conversationId,
    body: 'An overdue conversation was reassigned to you',
  });
  await publishEvent({ type: 'notification', userId: agent.id });
  log.info({ conversationId, from: fromUserId, to: agent.id }, 'reassigned after SLA breach');
}
