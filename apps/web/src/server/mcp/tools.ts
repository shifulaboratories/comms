import 'server-only';
import { z } from 'zod';
import { desc, eq, inArray, sql } from '@comms/db';
import { messages, macros, tags } from '@comms/db';
import { db } from '@/server/db';
import { customerMessagingRefusal, requireDbUser } from '@/lib/session';
import { saveDraft } from '@/server/actions/drafts';
import {
  listAgents,
  listConversations,
  listInboxes,
  listMacros,
  listTags,
  type ConversationFilter,
} from '@/server/queries';
import { sendMessage, updateConversation, toggleTag } from '@/server/actions/inbox';
import { findSearchMatches } from '@/server/search';
import { applyMacro } from '@/server/actions/macros';
import { createAndApplyTag } from '@/server/actions/views';
import { startConversation } from '@/server/actions/new-conversation';
import { ToolError, type ToolDefinition } from './protocol';
import { CONVERSATION_ID } from './refs';
import { requireConversation } from './lookup';

/**
 * The tools Comms exposes over MCP.
 *
 * Every write goes through the same server action the UI calls, under the
 * token owner's identity (see `runAsUser`), so permissions, signatures, STOP
 * opt-outs, the undo-send window, SLA clocks, realtime updates and the audit
 * trail all behave exactly as if that person had clicked the button.
 */

const STATUS = ['open', 'pending', 'snoozed', 'closed'] as const;
const PRIORITY = ['low', 'normal', 'high', 'urgent'] as const;

/** Parse tool arguments, turning a zod failure into a message the model can act on. */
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

function iso(d: Date | null | undefined): string | null {
  return d ? d.toISOString() : null;
}

function unwrap<T extends { ok: boolean }>(res: T): Extract<T, { ok: true }> {
  if (!res.ok) throw new ToolError((res as unknown as { error: string }).error);
  return res as Extract<T, { ok: true }>;
}

type ListRow = Awaited<ReturnType<typeof listConversations>>[number];

function conversationTitle(c: {
  title: string | null;
  contact?: { displayName: string | null; identities?: { value: string }[] } | null;
}): string {
  return (
    c.contact?.displayName?.trim() ||
    c.title?.trim() ||
    c.contact?.identities?.[0]?.value ||
    'Unknown contact'
  );
}

function summarizeRow(c: ListRow) {
  return {
    id: c.id,
    number: c.number,
    title: conversationTitle(c),
    status: c.status,
    priority: c.priority,
    kind: c.kind,
    isGroup: c.isGroup,
    inbox: c.inbox?.name ?? null,
    assignee: c.assignee ? { id: c.assignee.id, name: c.assignee.name } : null,
    tags: c.tags.map((t) => t.tag.name),
    unreadCount: c.unreadCount,
    lastMessageAt: iso(c.lastMessageAt),
    lastMessagePreview: c.lastMessagePreview,
    slaBreached: Boolean(c.slaBreachedAt),
    responseDueAt: iso(c.nextResponseDueAt),
    snoozedUntil: iso(c.snoozedUntil),
  };
}

/** Accept a user id, an email, a name, or "me"; null/"none" unassigns. */
async function resolveAssignee(value: string | null): Promise<string | null> {
  if (value === null || value === 'none' || value === '') return null;
  if (value === 'me') return (await requireDbUser()).id;
  const agents = await listAgents();
  const v = value.toLowerCase();
  const hit =
    agents.find((a) => a.id === value) ??
    agents.find((a) => a.email.toLowerCase() === v) ??
    agents.find((a) => (a.name ?? '').toLowerCase() === v);
  if (!hit) {
    throw new ToolError(
      `No active teammate matches "${value}". Use list_teammates to see who can be assigned.`,
    );
  }
  return hit.id;
}

const listConversationsInput = z.object({
  status: z.enum(['active', 'open', 'pending', 'snoozed', 'closed', 'all']).default('active'),
  assignee: z.string().optional(),
  inboxId: z.string().optional(),
  priority: z.array(z.enum(PRIORITY)).optional(),
  tag: z.string().optional(),
  unreadOnly: z.boolean().optional(),
  slaBreached: z.boolean().optional(),
  kind: z.enum(['person', 'unknown', 'automated', 'otp']).optional(),
  limit: z.number().int().min(1).max(100).default(25),
});

const conversationIdInput = z.object({ conversationId: z.string().min(1) });

export const TOOLS: ToolDefinition[] = [
  {
    name: 'whoami',
    title: 'Who am I',
    description:
      'Return the Comms teammate this token acts as: name, email and role permissions. Replies and notes you send are attributed to this person.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
    handler: async () => {
      const me = await requireDbUser();
      return {
        id: me.id,
        name: me.name,
        email: me.email,
        role: me.roleName,
        permissions: me.permissions,
      };
    },
  },
  {
    name: 'list_inboxes',
    title: 'List inboxes',
    description:
      'List the shared inboxes (one per iMessage number) and whether each one is connected right now.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
    handler: async () => {
      await requireDbUser();
      const rows = await listInboxes();
      return {
        inboxes: rows.map((i) => ({
          id: i.id,
          name: i.name,
          channel: i.channelType,
          isDefault: i.isDefault,
          connection: i.connections[0]
            ? {
                status: i.connections[0].status,
                privateApi: Boolean(i.connections[0].capabilities?.privateApi),
                lastHeartbeatAt: iso(i.connections[0].lastHeartbeatAt),
              }
            : null,
        })),
      };
    },
  },
  {
    name: 'list_conversations',
    title: 'List conversations',
    description:
      'List conversations (tickets), newest activity first. Default is the active inbox (open + pending). Filter by status, assignee ("me", "unassigned", or a teammate id/email/name), inbox, priority, tag name, unread, SLA breach, or correspondent kind.',
    inputSchema: {
      type: 'object',
      properties: {
        status: {
          type: 'string',
          enum: ['active', 'open', 'pending', 'snoozed', 'closed', 'all'],
          default: 'active',
        },
        assignee: {
          type: 'string',
          description: '"me", "unassigned", or a teammate id, email or name',
        },
        inboxId: { type: 'string' },
        priority: { type: 'array', items: { type: 'string', enum: PRIORITY } },
        tag: { type: 'string', description: 'Tag name' },
        unreadOnly: { type: 'boolean' },
        slaBreached: { type: 'boolean' },
        kind: { type: 'string', enum: ['person', 'unknown', 'automated', 'otp'] },
        limit: { type: 'integer', minimum: 1, maximum: 100, default: 25 },
      },
    },
    annotations: { readOnlyHint: true },
    handler: async (args) => {
      const me = await requireDbUser();
      const input = parse(listConversationsInput, args);
      const filter: ConversationFilter = {
        status: input.status,
        inboxId: input.inboxId,
        priorityIn: input.priority,
        unreadOnly: input.unreadOnly,
        slaBreached: input.slaBreached,
        kind: input.kind,
        currentUserId: me.id,
        // One past the limit tells us whether there is more, without loading
        // (and computing media flags for) the default hundred rows.
        limit: input.limit + 1,
      };
      if (input.assignee) {
        filter.assignee =
          input.assignee === 'me' || input.assignee === 'unassigned'
            ? input.assignee
            : ((await resolveAssignee(input.assignee)) ?? 'unassigned');
      }
      if (input.tag) {
        const tag = await db.query.tags.findFirst({ where: eq(tags.name, input.tag) });
        if (!tag) throw new ToolError(`No tag named "${input.tag}". Use list_tags.`);
        filter.tagIds = [tag.id];
      }
      const rows = await listConversations(filter);
      return {
        conversations: rows.slice(0, input.limit).map(summarizeRow),
        truncated: rows.length > input.limit,
      };
    },
  },
  {
    name: 'search_conversations',
    title: 'Search conversations',
    description:
      'Full-text search across message bodies, contact names, phone numbers, emails and conversation titles. Supports "quoted phrases", OR, and -exclusions. Newest activity first. Optionally keep only one status ("active" = open + pending). Use get_conversation on a hit to read it.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', minLength: 2 },
        status: {
          type: 'string',
          enum: ['active', 'open', 'pending', 'snoozed', 'closed', 'all'],
          default: 'all',
        },
        limit: { type: 'integer', minimum: 1, maximum: 50, default: 20 },
      },
      required: ['query'],
    },
    annotations: { readOnlyHint: true },
    handler: async (args) => {
      await requireDbUser();
      const input = parse(
        z.object({
          query: z.string().trim().min(2),
          status: z.enum(['active', 'open', 'pending', 'snoozed', 'closed', 'all']).default('all'),
          limit: z.number().int().min(1).max(50).default(20),
        }),
        args,
      );
      const keep = (status: string) =>
        input.status === 'all' ||
        status === input.status ||
        (input.status === 'active' && (status === 'open' || status === 'pending'));
      // Over-fetch when filtering so a status filter still fills the page.
      const rows = await findSearchMatches(input.query, input.status === 'all' ? input.limit : 100);
      const hits = rows.filter((c) => keep(c.status));
      return {
        results: hits.slice(0, input.limit).map((c) => ({
          id: c.id,
          number: c.number,
          title: c.contact?.displayName?.trim() || c.title?.trim() || 'Unknown contact',
          status: c.status,
          priority: c.priority,
          assigneeId: c.assigneeId,
          isGroup: c.isGroup,
          lastMessageAt: iso(c.lastMessageAt),
          lastMessagePreview: c.lastMessagePreview,
        })),
        truncated: hits.length > input.limit,
      };
    },
  },
  {
    name: 'get_conversation',
    title: 'Read a conversation',
    description:
      'Read one conversation: ticket state, contact, tags, and its most recent messages (oldest first). Internal notes are included and marked isInternalNote — they were never sent to the customer.',
    inputSchema: {
      type: 'object',
      properties: {
        conversationId: CONVERSATION_ID,
        messageLimit: { type: 'integer', minimum: 1, maximum: 200, default: 40 },
      },
      required: ['conversationId'],
    },
    annotations: { readOnlyHint: true },
    handler: async (args) => {
      await requireDbUser();
      const input = parse(
        conversationIdInput.extend({ messageLimit: z.number().int().min(1).max(200).default(40) }),
        args,
      );
      const conv = await requireConversation(input.conversationId);
      const recent = await db.query.messages.findMany({
        where: eq(messages.conversationId, conv.id),
        orderBy: [desc(messages.createdAt)],
        limit: input.messageLimit,
        with: {
          attachments: {
            columns: { fileName: true, mimeType: true, isVoiceMemo: true, transcript: true },
          },
          authorUser: { columns: { name: true } },
        },
      });
      return {
        conversation: {
          id: conv.id,
          number: conv.number,
          title: conversationTitle(conv),
          status: conv.status,
          priority: conv.priority,
          isGroup: conv.isGroup,
          inbox: conv.inbox?.name ?? null,
          assignee: conv.assignee ? { id: conv.assignee.id, name: conv.assignee.name } : null,
          tags: conv.tags.map((t) => t.tag.name),
          snoozedUntil: iso(conv.snoozedUntil),
          responseDueAt: iso(conv.nextResponseDueAt),
          slaBreached: Boolean(conv.slaBreachedAt),
        },
        contact: conv.contact
          ? {
              id: conv.contact.id,
              name: conv.contact.displayName,
              company: conv.contact.company,
              notes: conv.contact.notes,
              addresses: conv.contact.identities.map((i) => i.value),
              optedOut: Boolean(conv.contact.optedOutAt),
            }
          : null,
        messages: recent.reverse().map((m) => ({
          id: m.id,
          at: iso(m.sentAt ?? m.createdAt),
          direction: m.direction,
          from:
            m.authorType === 'contact'
              ? 'customer'
              : m.authorType === 'agent'
                ? (m.authorUser?.name ?? 'teammate')
                : m.authorType,
          isInternalNote: m.isPrivateNote,
          body: m.isRetracted ? '(unsent)' : m.body,
          reaction: m.reactionType,
          status: m.status,
          attachments: m.attachments.map((a) => ({
            fileName: a.fileName,
            mimeType: a.mimeType,
            ...(a.isVoiceMemo ? { voiceMemo: true, transcript: a.transcript } : {}),
          })),
        })),
      };
    },
  },
  {
    name: 'send_reply',
    title: 'Send a reply',
    description:
      "Send a message to the customer over the conversation's channel (iMessage). It is sent as you, with your signature, after the workspace undo window. Optionally schedule it for later with an ISO timestamp. Blocked if the contact replied STOP.",
    inputSchema: {
      type: 'object',
      properties: {
        conversationId: CONVERSATION_ID,
        body: { type: 'string', minLength: 1 },
        scheduledFor: { type: 'string', format: 'date-time' },
      },
      required: ['conversationId', 'body'],
    },
    annotations: { destructiveHint: false, openWorldHint: true },
    reachesCustomer: true,
    handler: async (args) => {
      const input = parse(
        conversationIdInput.extend({
          body: z.string().min(1).max(10_000),
          scheduledFor: z.string().datetime({ offset: true }).optional(),
        }),
        args,
      );
      const conv = await requireConversation(input.conversationId);
      const res = unwrap(
        await sendMessage({
          conversationId: conv.id,
          body: input.body,
          scheduledFor: input.scheduledFor,
          // Written by an AI agent with no human edit in between — Reports
          // counts it as work the AI handled.
          ai: { kind: 'agent', text: input.body, via: 'mcp' },
        }),
      );
      return {
        messageId: res.messageId,
        queued: true,
        ...(input.scheduledFor
          ? { scheduledFor: input.scheduledFor }
          : { sendsInSeconds: res.undoMs / 1000 }),
      };
    },
  },
  {
    name: 'add_internal_note',
    title: 'Add an internal note',
    description:
      'Add a private note to a conversation for teammates. Never sent to the customer. @mention a teammate (by name without spaces, or email) to notify them.',
    inputSchema: {
      type: 'object',
      properties: { conversationId: CONVERSATION_ID, body: { type: 'string', minLength: 1 } },
      required: ['conversationId', 'body'],
    },
    annotations: { destructiveHint: false, openWorldHint: false },
    handler: async (args) => {
      const input = parse(
        conversationIdInput.extend({ body: z.string().min(1).max(10_000) }),
        args,
      );
      const conv = await requireConversation(input.conversationId);
      const res = unwrap(
        await sendMessage({
          conversationId: conv.id,
          body: input.body,
          isPrivateNote: true,
        }),
      );
      return { messageId: res.messageId };
    },
  },
  {
    name: 'update_conversation',
    title: 'Update a ticket',
    description:
      'Change a conversation\'s ticket state: status (open, pending, snoozed, closed), priority, assignee ("me", a teammate id/email/name, or null to unassign), and snoozedUntil (ISO timestamp; use with status "snoozed"). Closing may send the CSAT survey if the inbox has it on.',
    inputSchema: {
      type: 'object',
      properties: {
        conversationId: CONVERSATION_ID,
        status: { type: 'string', enum: STATUS },
        priority: { type: 'string', enum: PRIORITY },
        assignee: { type: ['string', 'null'] },
        snoozedUntil: { type: ['string', 'null'], format: 'date-time' },
      },
      required: ['conversationId'],
    },
    annotations: { idempotentHint: true, destructiveHint: false },
    handler: async (args) => {
      const input = parse(
        conversationIdInput.extend({
          status: z.enum(STATUS).optional(),
          priority: z.enum(PRIORITY).optional(),
          assignee: z.string().nullable().optional(),
          snoozedUntil: z.string().datetime({ offset: true }).nullable().optional(),
        }),
        args,
      );
      if (input.status === 'snoozed' && !input.snoozedUntil) {
        throw new ToolError('Snoozing needs snoozedUntil (when it should come back).');
      }
      const before = await requireConversation(input.conversationId);
      unwrap(
        await updateConversation({
          id: before.id,
          status: input.status,
          priority: input.priority,
          assigneeId:
            input.assignee === undefined ? undefined : await resolveAssignee(input.assignee),
          snoozedUntil: input.snoozedUntil,
        }),
      );
      const conv = await requireConversation(before.id);
      return {
        id: conv.id,
        status: conv.status,
        priority: conv.priority,
        assignee: conv.assignee ? { id: conv.assignee.id, name: conv.assignee.name } : null,
        snoozedUntil: iso(conv.snoozedUntil),
      };
    },
  },
  {
    name: 'tag_conversation',
    title: 'Tag a conversation',
    description:
      'Add and/or remove tags on a conversation, by tag name (case-insensitive). Tags must already exist (see list_tags) unless createMissing=true, which creates new ones and needs the "Manage workspace" permission — prefer existing tags so the list stays tidy.',
    inputSchema: {
      type: 'object',
      properties: {
        conversationId: CONVERSATION_ID,
        add: { type: 'array', items: { type: 'string' } },
        remove: { type: 'array', items: { type: 'string' } },
        createMissing: { type: 'boolean', default: false },
      },
      required: ['conversationId'],
    },
    annotations: { idempotentHint: true, destructiveHint: false },
    handler: async (args) => {
      const input = parse(
        conversationIdInput.extend({
          add: z.array(z.string()).default([]),
          remove: z.array(z.string()).default([]),
          createMissing: z.boolean().default(false),
        }),
        args,
      );
      const conv = await requireConversation(input.conversationId);
      const names = [...input.add, ...input.remove];
      const lower = [...new Set(names.map((n) => n.trim().toLowerCase()))];
      const found = lower.length
        ? await db.query.tags.findMany({ where: inArray(sql`lower(${tags.name})`, lower) })
        : [];
      const key = (n: string) => n.trim().toLowerCase();
      const byName = new Map(found.map((t) => [t.name.toLowerCase(), t.id]));
      const unknown = (list: string[]) => list.filter((n) => !byName.has(key(n)));
      if (unknown(input.remove).length) {
        throw new ToolError(`Unknown tag(s): ${unknown(input.remove).join(', ')}. Use list_tags.`);
      }
      const toCreate = [...new Set(unknown(input.add).map((n) => n.trim()))];
      if (toCreate.length && !input.createMissing) {
        throw new ToolError(
          `Unknown tag(s): ${toCreate.join(', ')}. Use list_tags, or pass createMissing=true to create them.`,
        );
      }
      const current = new Set(conv.tags.map((t) => t.tag.id));
      // createAndApplyTag checks the permission and applies the new tag too.
      for (const name of toCreate) {
        const { tagId } = unwrap(await createAndApplyTag({ conversationId: conv.id, name }));
        byName.set(key(name), tagId);
        current.add(tagId);
      }
      // toggleTag flips, so only call it where the state actually differs.
      for (const n of input.add) {
        const id = byName.get(key(n))!;
        if (!current.has(id)) {
          unwrap(await toggleTag(conv.id, id));
          current.add(id);
        }
      }
      for (const n of input.remove) {
        const id = byName.get(key(n))!;
        if (current.has(id)) {
          unwrap(await toggleTag(conv.id, id));
          current.delete(id);
        }
      }
      const after = await requireConversation(conv.id);
      return {
        id: conv.id,
        tags: after.tags.map((t) => t.tag.name),
        ...(toCreate.length ? { created: toCreate } : {}),
      };
    },
  },
  {
    name: 'list_tags',
    title: 'List tags',
    description: "List the workspace's tags.",
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
    handler: async () => {
      await requireDbUser();
      return { tags: (await listTags()).map((t) => ({ id: t.id, name: t.name })) };
    },
  },
  {
    name: 'list_teammates',
    title: 'List teammates',
    description: 'List active teammates who can be assigned conversations.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
    handler: async () => {
      await requireDbUser();
      return {
        teammates: (await listAgents()).map((a) => ({
          id: a.id,
          name: a.name,
          email: a.email,
          role: a.role?.name ?? null,
        })),
      };
    },
  },
  {
    name: 'list_macros',
    title: 'List macros',
    description:
      'List macros (canned responses). Each has a template body and may carry ticket actions (close, tag, assign) that run when applied with apply_macro. Pass query to filter by name, shortcut or text.',
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string', description: 'Words to look for' } },
    },
    annotations: { readOnlyHint: true },
    handler: async (args) => {
      await requireDbUser();
      const { query } = parse(z.object({ query: z.string().optional() }), args);
      const words = (query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
      const all = await listMacros();
      const hits = words.length
        ? all.filter((m) => {
            const hay = `${m.name} ${m.shortcut ?? ''} ${m.body}`.toLowerCase();
            return words.every((w) => hay.includes(w));
          })
        : all;
      return {
        macros: hits.map((m) => ({
          id: m.id,
          name: m.name,
          shortcut: m.shortcut,
          body: m.body,
          actions: m.actions,
        })),
      };
    },
  },
  {
    name: 'apply_macro',
    title: 'Apply a macro',
    description:
      'Apply a macro to a conversation: runs its ticket actions and renders its text for this customer. By default the rendered text is also sent as a reply (or saved as a draft if this connection cannot message customers); pass send=false to only get the text back (e.g. to edit it first).',
    inputSchema: {
      type: 'object',
      properties: {
        conversationId: CONVERSATION_ID,
        macroId: { type: 'string' },
        send: { type: 'boolean', default: true },
      },
      required: ['conversationId', 'macroId'],
    },
    annotations: { destructiveHint: false, openWorldHint: true },
    handler: async (args) => {
      const input = parse(
        conversationIdInput.extend({ macroId: z.string().min(1), send: z.boolean().default(true) }),
        args,
      );
      const exists = await db.query.macros.findFirst({ where: eq(macros.id, input.macroId) });
      if (!exists) throw new ToolError(`No macro with id "${input.macroId}". Use list_macros.`);
      const conv = await requireConversation(input.conversationId);
      const res = unwrap(await applyMacro({ macroId: input.macroId, conversationId: conv.id }));
      let messageId: string | null = null;
      // A drafts-only connection still gets the work done: the text lands in
      // the composer for a person to send.
      if (input.send && res.body.trim() && customerMessagingRefusal()) {
        await saveDraft({ conversationId: conv.id, body: res.body });
        return {
          body: res.body,
          appliedActions: res.appliedActions,
          sent: false,
          savedAsDraft: true,
        };
      }
      if (input.send && res.body.trim()) {
        messageId = unwrap(
          await sendMessage({ conversationId: conv.id, body: res.body }),
        ).messageId;
      }
      return {
        body: res.body,
        appliedActions: res.appliedActions,
        sent: Boolean(messageId),
        messageId,
      };
    },
  },
  {
    name: 'start_conversation',
    title: 'Message someone new',
    description:
      'Send the first message to a phone number or email address. If a conversation with that person already exists, the message goes there instead of creating a duplicate.',
    inputSchema: {
      type: 'object',
      properties: {
        address: { type: 'string', description: 'Phone number (any format) or iMessage email' },
        body: { type: 'string', minLength: 1 },
        inboxId: { type: 'string', description: 'Defaults to the default inbox' },
      },
      required: ['address', 'body'],
    },
    annotations: { destructiveHint: false, openWorldHint: true },
    reachesCustomer: true,
    handler: async (args) => {
      const input = parse(
        z.object({
          address: z.string().min(3),
          body: z.string().min(1).max(10_000),
          inboxId: z.string().optional(),
        }),
        args,
      );
      const res = unwrap(
        await startConversation({
          address: input.address,
          message: input.body,
          inboxId: input.inboxId,
        }),
      );
      // For a known person startConversation only finds the thread (the UI
      // then opens it with the text in the composer), so send it ourselves.
      if (res.existing) {
        const sent = unwrap(
          await sendMessage({ conversationId: res.conversationId, body: input.body }),
        );
        return { conversationId: res.conversationId, existing: true, messageId: sent.messageId };
      }
      return { conversationId: res.conversationId, existing: false };
    },
  },
];
