import 'server-only';
import { z } from 'zod';
import { and, eq } from '@comms/db';
import { contactFacts, drafts } from '@comms/db';
import { publishEvent } from '@comms/core';
import { db } from '@/server/db';
import { requireDbUser } from '@/lib/session';
import { parseNaturalTime } from '@/lib/parse-time';
import { getPersonProfile, inboxCounts, listAgents } from '@/server/queries';
import { findConversation, requireConversation } from './lookup';
import { setFollowUp, updateConversation } from '@/server/actions/inbox';
import { saveDraft, shareMyDraft } from '@/server/actions/drafts';
import { addContactFact, nameContact, updateContactDetails } from '@/server/actions/contacts';
import { ToolError, type ToolDefinition } from './protocol';
import { CONVERSATION_ID } from './refs';

/**
 * The second wave of MCP tools: a morning overview, bulk triage, drafts a
 * person approves, contacts and follow-ups. Same rule as tools.ts: every write
 * goes through the server action the UI uses.
 */

const STATUS = ['open', 'pending', 'snoozed', 'closed'] as const;
const PRIORITY = ['low', 'normal', 'high', 'urgent'] as const;

function parse<T extends z.ZodTypeAny>(schema: T, args: unknown): z.infer<T> {
  const r = schema.safeParse(args);
  if (!r.success) {
    throw new ToolError(
      'Invalid arguments: ' +
        r.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; '),
    );
  }
  return r.data;
}

function unwrap<T extends { ok: boolean; error?: string }>(res: T): T {
  if (!res.ok) throw new ToolError(res.error ?? 'That did not work.');
  return res;
}

/** An ISO timestamp, or plain words like "tomorrow 9am" / "in 2 hours" / "monday". */
export function parseWhen(value: string, now = new Date()): Date {
  const iso = Date.parse(value);
  if (/^\d{4}-\d{2}-\d{2}/.test(value) && !Number.isNaN(iso)) return new Date(iso);
  const nat = parseNaturalTime(value, now);
  if (!nat) {
    throw new ToolError(
      `Couldn't read "${value}" as a time. Use an ISO timestamp or words like "tomorrow 9am" or "in 3 days".`,
    );
  }
  return nat;
}

async function resolveAssignee(value: string | null): Promise<string | null> {
  if (value === null || value === 'none' || value === '') return null;
  if (value === 'me') return (await requireDbUser()).id;
  const agents = await listAgents();
  const v = value.toLowerCase();
  const hit =
    agents.find((a) => a.id === value) ??
    agents.find((a) => a.email.toLowerCase() === v) ??
    agents.find((a) => (a.name ?? '').toLowerCase() === v);
  if (!hit) throw new ToolError(`No active teammate matches "${value}". Use list_teammates.`);
  return hit.id;
}

async function contactIdFrom(input: { contactId?: string; conversationId?: string }) {
  if (input.contactId) return input.contactId;
  if (!input.conversationId) throw new ToolError('Pass contactId or conversationId.');
  const conv = await requireConversation(input.conversationId);
  if (!conv.contactId) throw new ToolError('That conversation is a group with no single contact.');
  return conv.contactId;
}

const contactRef = {
  contactId: { type: 'string' },
  conversationId: {
    type: 'string',
    description: 'Or the conversation (id or "#1042") whose contact you mean.',
  },
};

export const MORE_TOOLS: ToolDefinition[] = [
  {
    name: 'inbox_overview',
    title: 'Inbox at a glance',
    description:
      'Counts that say what needs doing: active conversations, how many are yours, unassigned, unread and waiting on you or nobody, snoozed, and your unsent drafts. Start here when asked "what needs attention?".',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
    handler: async () => {
      const me = await requireDbUser();
      const c = await inboxCounts(me.id);
      return {
        active: c.open,
        mine: c.mine,
        unassigned: c.unassigned,
        needsAttention: c.attention,
        snoozed: c.snoozed,
        myDrafts: c.drafts,
        hint:
          c.attention > 0
            ? 'list_conversations with unreadOnly=true and assignee "me" or "unassigned" shows the ones waiting.'
            : 'Nothing unread is waiting on you.',
      };
    },
  },
  {
    name: 'bulk_update_conversations',
    title: 'Update many tickets at once',
    description:
      'Apply the same change to up to 100 conversations: status, priority, assignee ("me", a teammate id/email/name, or null to unassign) and/or snoozedUntil (ISO or words like "tomorrow 9am"). Each one goes through the normal update, so SLA clocks, CSAT surveys and the timeline behave as if done by hand. Returns which succeeded.',
    inputSchema: {
      type: 'object',
      properties: {
        conversationIds: {
          type: 'array',
          items: { type: 'string' },
          minItems: 1,
          maxItems: 100,
          description: 'Conversation ids or ticket numbers like "#1042".',
        },
        status: { type: 'string', enum: STATUS },
        priority: { type: 'string', enum: PRIORITY },
        assignee: { type: ['string', 'null'] },
        snoozedUntil: { type: 'string' },
      },
      required: ['conversationIds'],
    },
    annotations: { idempotentHint: true, destructiveHint: false },
    handler: async (args) => {
      const input = parse(
        z.object({
          conversationIds: z.array(z.string().min(1)).min(1).max(100),
          status: z.enum(STATUS).optional(),
          priority: z.enum(PRIORITY).optional(),
          assignee: z.string().nullable().optional(),
          snoozedUntil: z.string().optional(),
        }),
        args,
      );
      const snoozeAt = input.snoozedUntil ? parseWhen(input.snoozedUntil) : undefined;
      const status = input.status ?? (snoozeAt ? 'snoozed' : undefined);
      if (status === 'snoozed' && !snoozeAt) {
        throw new ToolError('Snoozing needs snoozedUntil (when they should come back).');
      }
      if (!status && !input.priority && input.assignee === undefined) {
        throw new ToolError('Nothing to change: pass status, priority, assignee or snoozedUntil.');
      }
      const assigneeId =
        input.assignee === undefined ? undefined : await resolveAssignee(input.assignee);
      const ids = [...new Set(input.conversationIds)];
      const updated: string[] = [];
      const failed: { id: string; error: string }[] = [];
      for (const ref of ids) {
        const conv = await findConversation(ref);
        if (!conv) {
          failed.push({ id: ref, error: 'No such conversation.' });
          continue;
        }
        const id = conv.id;
        const res = await updateConversation({
          id,
          status,
          priority: input.priority,
          assigneeId,
          snoozedUntil: snoozeAt ? snoozeAt.toISOString() : undefined,
        });
        if (res.ok) updated.push(id);
        else failed.push({ id, error: res.error });
      }
      return { updated: updated.length, failed };
    },
  },
  {
    name: 'draft_reply',
    title: 'Draft a reply for a person to send',
    description:
      "Put a reply in the conversation's composer as a draft instead of sending it. You (the token's owner) see it when you open the thread and press Send after checking it. Set share=true to also offer it to the team for approval, so any teammate can send it. Refuses to overwrite an unsent draft unless replace=true. This is the safe default when a human should review what goes to a customer.",
    inputSchema: {
      type: 'object',
      properties: {
        conversationId: CONVERSATION_ID,
        body: { type: 'string', minLength: 1 },
        share: { type: 'boolean', default: false },
        replace: { type: 'boolean', default: false },
      },
      required: ['conversationId', 'body'],
    },
    annotations: { destructiveHint: false, idempotentHint: true },
    handler: async (args) => {
      const input = parse(
        z.object({
          conversationId: z.string().min(1),
          body: z.string().trim().min(1).max(10_000),
          share: z.boolean().default(false),
          replace: z.boolean().default(false),
        }),
        args,
      );
      const me = await requireDbUser();
      const conv = await requireConversation(input.conversationId);
      if (!input.replace) {
        const existing = await db.query.drafts.findFirst({
          where: and(eq(drafts.conversationId, conv.id), eq(drafts.userId, me.id)),
          columns: { body: true },
        });
        if (existing?.body.trim() && existing.body.trim() !== input.body) {
          throw new ToolError(
            `There's already an unsent draft here: "${existing.body.slice(0, 200)}". Pass replace=true to overwrite it.`,
          );
        }
      }
      unwrap(await saveDraft({ conversationId: conv.id, body: input.body }));
      if (input.share) {
        const shared = await shareMyDraft(conv.id);
        if (!shared.ok) throw new ToolError(shared.error ?? 'Could not share the draft.');
      } else {
        // The person may have Comms open: put the draft marker on the row now.
        await publishEvent({
          type: 'conversation.updated',
          conversationId: conv.id,
          inboxId: conv.inboxId,
        });
      }
      return {
        conversationId: conv.id,
        saved: true,
        shared: input.share,
        next: input.share
          ? 'Teammates see it under the thread and can send it.'
          : 'It is in the composer; open the thread in Comms to review and send.',
      };
    },
  },
  {
    name: 'get_contact',
    title: 'Read a contact',
    description:
      'Everything Comms knows about a person: name, company, notes, custom fields, remembered facts, phone numbers and emails, message stats, and all their conversations (one-to-one and groups). Pass contactId, or a conversationId to look up its contact.',
    inputSchema: { type: 'object', properties: contactRef },
    annotations: { readOnlyHint: true },
    handler: async (args) => {
      const input = parse(
        z.object({ contactId: z.string().optional(), conversationId: z.string().optional() }),
        args,
      );
      if (!input.contactId && !input.conversationId) {
        throw new ToolError('Pass contactId or conversationId.');
      }
      await requireDbUser();
      const id = await contactIdFrom(input);
      const p = await getPersonProfile(id);
      if (!p) throw new ToolError(`No contact with id "${id}".`);
      const facts = await db.query.contactFacts.findMany({
        where: eq(contactFacts.contactId, id),
        columns: { key: true, value: true, source: true },
      });
      return {
        id: p.contact.id,
        name: p.contact.displayName,
        company: p.contact.company,
        notes: p.contact.notes,
        fields: p.contact.attributes,
        facts: facts.map((f) => ({ key: f.key, value: f.value, from: f.source })),
        optedOut: Boolean(p.contact.optedOutAt),
        addresses: p.identities.map((i) => ({ kind: i.kind, value: i.value })),
        stats: p.stats,
        conversations: p.conversations.map((c) => ({
          id: c.id,
          title: c.title,
          isGroup: c.isGroup,
          status: c.status,
          inbox: c.inbox?.name ?? null,
          lastMessageAt: c.lastMessageAt,
          lastMessagePreview: c.lastMessagePreview,
        })),
      };
    },
  },
  {
    name: 'update_contact',
    title: 'Update a contact',
    description:
      'Name a contact, set their company or notes, or remember a fact about them (e.g. fact {"key":"plan","value":"Pro, renews in March"}). Facts show on the contact panel and help the AI later. Pass contactId or conversationId.',
    inputSchema: {
      type: 'object',
      properties: {
        ...contactRef,
        name: { type: 'string', maxLength: 80 },
        company: { type: ['string', 'null'] },
        notes: { type: ['string', 'null'], description: 'Replaces the notes.' },
        fact: {
          type: 'object',
          properties: { key: { type: 'string' }, value: { type: 'string' } },
          required: ['key', 'value'],
        },
      },
    },
    annotations: { destructiveHint: false, idempotentHint: true },
    handler: async (args) => {
      const input = parse(
        z.object({
          contactId: z.string().optional(),
          conversationId: z.string().optional(),
          name: z.string().trim().min(1).max(80).optional(),
          company: z.string().nullable().optional(),
          notes: z.string().nullable().optional(),
          fact: z.object({ key: z.string().min(1), value: z.string().min(1) }).optional(),
        }),
        args,
      );
      if (!input.contactId && !input.conversationId) {
        throw new ToolError('Pass contactId or conversationId.');
      }
      const id = await contactIdFrom(input);
      const changed: string[] = [];
      if (input.name) {
        unwrap(await nameContact({ contactId: id, name: input.name }));
        changed.push('name');
      }
      if (input.company !== undefined || input.notes !== undefined) {
        unwrap(
          await updateContactDetails({ contactId: id, company: input.company, notes: input.notes }),
        );
        if (input.company !== undefined) changed.push('company');
        if (input.notes !== undefined) changed.push('notes');
      }
      if (input.fact) {
        unwrap(await addContactFact({ contactId: id, ...input.fact }));
        changed.push(`fact:${input.fact.key}`);
      }
      if (!changed.length) throw new ToolError('Nothing to change.');
      return { contactId: id, changed };
    },
  },
  {
    name: 'set_follow_up',
    title: 'Follow up if no reply',
    description:
      'Bring a conversation back to you at a time if the customer has not replied by then (unlike snooze, a reply cancels it). "at" is an ISO timestamp or words like "friday 10am" / "in 3 days"; null cancels.',
    inputSchema: {
      type: 'object',
      properties: { conversationId: CONVERSATION_ID, at: { type: ['string', 'null'] } },
      required: ['conversationId', 'at'],
    },
    annotations: { idempotentHint: true, destructiveHint: false },
    handler: async (args) => {
      const input = parse(
        z.object({ conversationId: z.string().min(1), at: z.string().nullable() }),
        args,
      );
      const conv = await requireConversation(input.conversationId);
      const at = input.at ? parseWhen(input.at) : null;
      if (at && at.getTime() <= Date.now()) throw new ToolError('Pick a time in the future.');
      unwrap(await setFollowUp(conv.id, at ? at.toISOString() : null));
      return { conversationId: conv.id, followUpAt: at ? at.toISOString() : null };
    },
  },
];
