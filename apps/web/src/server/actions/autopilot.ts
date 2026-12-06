'use server';

import { revalidatePath } from 'next/cache';
import { and, desc, eq, ne } from '@comms/db';
import { conversations, messages } from '@comms/db';
import { outboundQueue, publishEvent } from '@comms/core';
import {
  AUTOPILOT_SETTING_KEY,
  chooseAutopilotAction,
  decideAutopilot,
  isAiConfigured,
  normalizeAutopilotConfig,
  type AutopilotConfig,
} from '@comms/ai';
import { db } from '@/server/db';
import { assertMayMessageCustomers, requirePermission, requireWriter } from '@/lib/session';
import { getSetting, setSetting } from '@/server/settings';

type ActionResult = { ok: true } | { ok: false; error: string };

export async function getAutopilotConfig(): Promise<AutopilotConfig> {
  await requirePermission('automations.manage');
  return normalizeAutopilotConfig(await getSetting(AUTOPILOT_SETTING_KEY));
}

export async function saveAutopilotConfig(input: AutopilotConfig): Promise<ActionResult> {
  await requirePermission('automations.manage');
  const config = normalizeAutopilotConfig(input);
  if (config.enabled && !(await isAiConfigured())) {
    return {
      ok: false,
      error: 'Connect an AI provider in Admin panel → AI before turning this on.',
    };
  }
  await setSetting(AUTOPILOT_SETTING_KEY, config);
  revalidatePath('/settings/autopilot');
  return { ok: true };
}

export type AutopilotTestResult =
  | { ok: false; error: string }
  | {
      ok: true;
      outcome: 'none' | 'draft' | 'schedule' | 'send';
      topicName: string | null;
      reply: string;
      reason: string;
      confidence: number;
      delayMinutes: number | null;
    };

/**
 * Dry run: what would autopilot do with this message? Uses the config as it
 * stands in the form, saved or not, and sends nothing.
 */
export async function testAutopilot(
  input: AutopilotConfig,
  customerMessage: string,
): Promise<AutopilotTestResult> {
  await requirePermission('automations.manage');
  if (!(await isAiConfigured())) {
    return { ok: false, error: 'Connect an AI provider in Admin panel → AI first.' };
  }
  const text = customerMessage.trim();
  if (!text) return { ok: false, error: 'Type a message to test.' };

  // The tester checks the topics, not the master switch.
  const config = { ...normalizeAutopilotConfig(input), enabled: true };
  try {
    const decision = await decideAutopilot({
      config,
      messages: [{ id: 'test', role: 'contact', author: null, text, at: new Date() }],
    });
    const action = chooseAutopilotAction(config, decision);
    return {
      ok: true,
      outcome: action.kind,
      topicName: action.kind === 'none' ? null : action.topic.name,
      reply: action.kind === 'none' ? decision.reply : action.reply,
      reason: action.reason,
      confidence: decision.confidence,
      delayMinutes: action.kind === 'schedule' ? Math.round(action.delayMs / 60_000) : null,
    };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

async function loadPendingAutopilot(messageId: string) {
  const msg = await db.query.messages.findFirst({ where: eq(messages.id, messageId) });
  if (!msg || !msg.metadata || !('autopilot' in msg.metadata)) return null;
  return msg;
}

/** Stop a scheduled autopilot reply. Any teammate who can reply can do this. */
export async function cancelAutopilotSend(messageId: string): Promise<ActionResult> {
  const user = await requireWriter();
  const msg = await loadPendingAutopilot(messageId);
  if (!msg) return { ok: false, error: 'Message not found.' };
  if (msg.status !== 'queued') return { ok: false, error: 'Too late — already sent.' };

  const removed = await outboundQueue()
    .remove(messageId)
    .catch(() => 0);
  if (!removed) return { ok: false, error: 'Too late — already sending.' };

  await db.delete(messages).where(eq(messages.id, messageId));
  const conv = await db.query.conversations.findFirst({
    where: eq(conversations.id, msg.conversationId),
    columns: { id: true, inboxId: true },
  });
  if (conv) {
    await db.insert(messages).values({
      conversationId: conv.id,
      direction: 'outbound',
      authorType: 'system',
      body: `${user.name ?? 'A teammate'} cancelled an autopilot reply`,
      status: 'sent',
      sentAt: new Date(),
    });
    const latest = await db.query.messages.findFirst({
      where: and(eq(messages.conversationId, conv.id), ne(messages.authorType, 'system')),
      orderBy: [desc(messages.createdAt)],
    });
    await db
      .update(conversations)
      .set({
        lastMessageAt: latest?.sentAt ?? latest?.createdAt ?? null,
        lastMessagePreview: latest?.body?.slice(0, 280) ?? '',
      })
      .where(eq(conversations.id, conv.id));
    await publishEvent({
      type: 'conversation.updated',
      conversationId: conv.id,
      inboxId: conv.inboxId,
    });
  }
  revalidatePath(`/inbox/${msg.conversationId}`);
  revalidatePath('/scheduled');
  return { ok: true };
}

/** Send a scheduled autopilot reply now instead of waiting out the delay. */
export async function sendAutopilotNow(messageId: string): Promise<ActionResult> {
  await requireWriter();
  assertMayMessageCustomers();
  const msg = await loadPendingAutopilot(messageId);
  if (!msg) return { ok: false, error: 'Message not found.' };
  if (msg.status !== 'queued') return { ok: false, error: 'Already sent.' };

  const job = await outboundQueue().getJob(messageId);
  if (!job) return { ok: false, error: 'Too late — already sending.' };
  await job.promote().catch(() => {});
  await db.update(messages).set({ scheduledFor: null }).where(eq(messages.id, messageId));

  revalidatePath(`/inbox/${msg.conversationId}`);
  revalidatePath('/scheduled');
  return { ok: true };
}
