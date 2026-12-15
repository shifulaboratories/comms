'use server';

import { revalidatePath } from 'next/cache';
import { and, eq, inArray, sql } from '@comms/db';
import { macros, conversations, conversationTags, messages } from '@comms/db';
import {
  renderTemplateWithCursor,
  firstNameOf,
  lastNameOf,
  dateContext,
  type TemplateContext,
} from '@comms/core';
import { db } from '@/server/db';
import { requireWriter } from '@/lib/session';
import { getOrgSettings, getSetting } from '@/server/settings';
import { planMacroActions } from '@/lib/macro-actions';
import type { BusinessHours } from '@/lib/availability';

export type MacroApplyResult =
  | { ok: true; body: string; cursor: number | null; appliedActions: string[] }
  | { ok: false; error: string };

/**
 * Apply a macro to a conversation: render its template variables against the
 * live conversation, run its actions (status / priority / assignee / tags),
 * and return the rendered text for the composer.
 *
 * `phase` splits the two halves for macros that send: the composer asks for
 * `render`, sends the reply, then asks for `actions` — so "reply + tag +
 * close" closes the conversation AFTER the reply has gone out, and a failed
 * send leaves the conversation untouched.
 */
export async function applyMacro(input: {
  macroId: string;
  conversationId: string;
  phase?: 'all' | 'render' | 'actions';
}): Promise<MacroApplyResult> {
  const user = await requireWriter();
  const phase = input.phase ?? 'all';

  const macro = await db.query.macros.findFirst({ where: eq(macros.id, input.macroId) });
  if (!macro) return { ok: false, error: 'Macro not found.' };

  const conv = await db.query.conversations.findFirst({
    where: eq(conversations.id, input.conversationId),
    with: {
      contact: { with: { identities: true } },
      inbox: { columns: { name: true } },
      tags: { columns: { tagId: true } },
    },
  });
  if (!conv) return { ok: false, error: 'Conversation not found.' };

  let body = '';
  let cursor: number | null = null;
  if (phase !== 'actions') {
    const [org, hours] = await Promise.all([
      getOrgSettings(),
      getSetting<Partial<BusinessHours>>('business_hours'),
    ]);
    const contactName = conv.contact?.displayName ?? null;
    const identities = conv.contact?.identities ?? [];
    const email = identities.find((i) => i.value.includes('@'))?.value ?? null;
    const phone = identities.find((i) => !i.value.includes('@'))?.value ?? null;
    const ctx: TemplateContext = {
      contact: {
        name: contactName,
        first_name: firstNameOf(contactName),
        last_name: lastNameOf(contactName),
        company: conv.contact?.company ?? null,
        phone,
        email,
      },
      agent: {
        name: user.name ?? null,
        first_name: firstNameOf(user.name),
        email: user.email ?? null,
      },
      ticket: { number: conv.number, status: conv.status },
      inbox: { name: conv.inbox?.name ?? null },
      org: { name: org.orgName ?? null },
      // The agent's own zone first: "today" is the day the person sending it sees.
      ...dateContext(new Date(), user.preferences?.timeZone || hours?.timezone),
    };
    ({ text: body, cursor } = renderTemplateWithCursor(macro.body, ctx));
  }

  const applied: string[] = [];
  if (phase !== 'render') {
    const plan = planMacroActions(
      macro.actions,
      {
        status: conv.status,
        priority: conv.priority,
        assigneeId: conv.assigneeId,
        tagIds: conv.tags.map((t) => t.tagId),
      },
      user.id,
    );
    applied.push(...plan.summary);
    if (Object.keys(plan.patch).length > 0) {
      await db.update(conversations).set(plan.patch).where(eq(conversations.id, conv.id));
    }
    for (const tagId of plan.addTagIds) {
      await db
        .insert(conversationTags)
        .values({ conversationId: conv.id, tagId })
        .onConflictDoNothing();
    }
    if (plan.removeTagIds.length > 0) {
      await db
        .delete(conversationTags)
        .where(
          and(
            eq(conversationTags.conversationId, conv.id),
            inArray(conversationTags.tagId, plan.removeTagIds),
          ),
        );
    }

    if (applied.length > 0) {
      await db.insert(messages).values({
        conversationId: conv.id,
        direction: 'outbound',
        authorType: 'system',
        authorUserId: user.id,
        body: `Macro "${macro.name}" applied — ${applied.join(', ')}`,
        status: 'sent',
        sentAt: new Date(),
      });
    }
  }

  // Usage stats: reveals what the team actually says, ranks the `/` picker,
  // and later feeds the AI brand-voice examples. Counted once per use, on the
  // half that always runs last.
  if (phase !== 'render') {
    await db
      .update(macros)
      .set({ usageCount: sql`${macros.usageCount} + 1`, lastUsedAt: new Date() })
      .where(eq(macros.id, macro.id));
    revalidatePath(`/inbox/${conv.id}`);
  }

  return { ok: true, body, cursor, appliedActions: applied };
}
