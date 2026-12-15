import {
  getDb,
  eq,
  and,
  lt,
  gt,
  lte,
  isNull,
  isNotNull,
  inArray,
  getOptionalFeatures,
} from '@comms/db';
import { conversations, messages, appSettings, notifications } from '@comms/db';
import {
  publishEvent,
  getRedis,
  logger,
  computeResponseDue,
  resolveSlaTargets,
  type SlaSettings,
  type AssignmentSettings,
} from '@comms/core';
import { getBusinessHours } from './automations.js';
import { reassignAfterBreach } from './assign.js';

export type { SlaSettings };

const log = logger.child({ module: 'sla' });

async function getSla(): Promise<SlaSettings | undefined> {
  const row = await getDb().query.appSettings.findFirst({ where: eq(appSettings.key, 'sla') });
  return (row?.value as SlaSettings | undefined) ?? undefined;
}

async function getAssignmentSettings(): Promise<AssignmentSettings> {
  const row = await getDb().query.appSettings.findFirst({
    where: eq(appSettings.key, 'assignment'),
  });
  return (row?.value as AssignmentSettings | undefined) ?? {};
}

/**
 * On an inbound message: capture a pending CSAT rating if the customer replied
 * with a 1–5, otherwise (re)arm the SLA response clock.
 */
export async function onInboundSlaCsat(
  conversationId: string,
  conv: typeof conversations.$inferSelect,
  bbText: string | null | undefined,
): Promise<void> {
  const db = getDb();
  const meta = (conv.metadata ?? {}) as { csat?: { awaiting?: boolean } };

  if (meta.csat?.awaiting) {
    const match = (bbText ?? '').trim().match(/^([1-5])$/);
    if (match) {
      const score = Number(match[1]);
      await db
        .update(conversations)
        .set({
          csatScore: score,
          metadata: { ...(conv.metadata ?? {}), csat: { score, at: new Date().toISOString() } },
        })
        .where(eq(conversations.id, conversationId));
      await db.insert(messages).values({
        conversationId,
        direction: 'outbound',
        authorType: 'system',
        body: `Customer rated the support ${score}/5`,
        status: 'sent',
        sentAt: new Date(),
      });
      return;
    }
  }

  const sla = await getSla();
  if (conv.status === 'closed') return;
  const { slaPolicies } = await getOptionalFeatures(db);

  if (!slaPolicies) {
    // The original SLA: every inbound message restarts the response clock.
    if (sla?.nextResponseMinutes) {
      const patch: Partial<typeof conversations.$inferInsert> = {
        nextResponseDueAt: new Date(Date.now() + sla.nextResponseMinutes * 60_000),
        slaBreachedAt: null,
      };
      if (!conv.firstResponseAt && !conv.firstResponseDueAt && sla.firstResponseMinutes) {
        patch.firstResponseDueAt = new Date(Date.now() + sla.firstResponseMinutes * 60_000);
      }
      await db.update(conversations).set(patch).where(eq(conversations.id, conversationId));
    }
    return;
  }

  // SLA policies: the clock starts at the first message nobody has answered
  // yet. A second "hello?" must not buy the team more time, and must not
  // quietly clear a breach that already happened. (A breach left over from a
  // clock that was since stopped, by closing or setting pending, is old news.)
  if (conv.nextResponseDueAt) return;
  const now = new Date();
  const answeredBefore = Boolean(conv.firstResponseAt);
  const due = computeResponseDue({
    now,
    targets: resolveSlaTargets(sla, conv.priority, true),
    answeredBefore,
    businessHours: sla?.businessHoursOnly ? await getBusinessHours() : null,
  });
  if (!due) return;
  const patch: Partial<typeof conversations.$inferInsert> = {
    nextResponseDueAt: due,
    slaBreachedAt: null,
  };
  if (!answeredBefore && !conv.firstResponseDueAt) patch.firstResponseDueAt = due;
  await db.update(conversations).set(patch).where(eq(conversations.id, conversationId));
}

/**
 * SLA policies: tell the assignee once, ahead of time, that a reply is about
 * to be overdue. Keyed on the due time itself, so a clock that is re-armed
 * later warns again, and a sweep that runs twice in the window doesn't.
 */
export async function warnAtRiskSlas(warnBeforeMinutes: number, now = new Date()): Promise<void> {
  if (!(warnBeforeMinutes > 0)) return;
  const db = getDb();
  const soon = await db
    .select({
      id: conversations.id,
      inboxId: conversations.inboxId,
      assigneeId: conversations.assigneeId,
      number: conversations.number,
      due: conversations.nextResponseDueAt,
    })
    .from(conversations)
    .where(
      and(
        isNotNull(conversations.nextResponseDueAt),
        gt(conversations.nextResponseDueAt, now),
        lte(conversations.nextResponseDueAt, new Date(now.getTime() + warnBeforeMinutes * 60_000)),
        isNull(conversations.slaBreachedAt),
        inArray(conversations.status, ['open', 'pending']),
      ),
    );

  const redis = getRedis();
  for (const c of soon) {
    if (!c.due) continue;
    const first = await redis.set(
      `comms:sla:warned:${c.id}:${c.due.getTime()}`,
      '1',
      'EX',
      7 * 24 * 3600,
      'NX',
    );
    if (!first) continue;
    const mins = Math.max(1, Math.round((c.due.getTime() - now.getTime()) / 60_000));
    if (c.assigneeId) {
      await db.insert(notifications).values({
        userId: c.assigneeId,
        type: 'system',
        conversationId: c.id,
        body: `SLA at risk on conversation #${c.number}: reply due in ${mins} min`,
      });
      await publishEvent({ type: 'notification', userId: c.assigneeId });
    }
    // Repaint the row so its due time turns amber without a reload.
    await publishEvent({ type: 'conversation.updated', conversationId: c.id, inboxId: c.inboxId });
  }
}

/** Sweep for conversations past their response-due time and flag the breach. */
export async function checkSlaBreaches(): Promise<void> {
  const db = getDb();
  const features = await getOptionalFeatures(db);
  if (features.slaPolicies) {
    const sla = await getSla();
    await warnAtRiskSlas(sla?.warnBeforeMinutes ?? 0).catch((err) =>
      log.warn({ err: (err as Error).message }, 'SLA warning sweep failed'),
    );
  }
  const assignment = features.assignmentRules ? await getAssignmentSettings() : {};
  const breached = await db
    .update(conversations)
    .set({ slaBreachedAt: new Date() })
    .where(
      and(
        isNotNull(conversations.nextResponseDueAt),
        lt(conversations.nextResponseDueAt, new Date()),
        isNull(conversations.slaBreachedAt),
        inArray(conversations.status, ['open', 'pending']),
      ),
    )
    .returning({
      id: conversations.id,
      inboxId: conversations.inboxId,
      assigneeId: conversations.assigneeId,
      number: conversations.number,
    });

  for (const c of breached) {
    await db.insert(messages).values({
      conversationId: c.id,
      direction: 'outbound',
      authorType: 'system',
      body: 'SLA breached — response overdue',
      status: 'sent',
      sentAt: new Date(),
    });
    if (c.assigneeId) {
      await db.insert(notifications).values({
        userId: c.assigneeId,
        type: 'assignment',
        conversationId: c.id,
        body: `SLA breached on conversation #${c.number}`,
      });
      await publishEvent({ type: 'notification', userId: c.assigneeId });
      if (assignment.reassignOnBreach) {
        await reassignAfterBreach(c.id, c.inboxId, c.assigneeId).catch((err) =>
          log.warn({ err: (err as Error).message, conversationId: c.id }, 'breach reassign failed'),
        );
      }
    }
    await publishEvent({ type: 'conversation.updated', conversationId: c.id, inboxId: c.inboxId });
  }
}
