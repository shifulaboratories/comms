import 'server-only';
import { z } from 'zod';
import { and, desc, eq, inArray, isNotNull, sql } from '@comms/db';
import {
  contactIdentities,
  contacts,
  conversations,
  drafts,
  getOptionalFeatures,
  messages,
  users,
} from '@comms/db';
import { db } from '@/server/db';
import { can, requireDbUser } from '@/lib/session';
import { getMessages, listAgents, type MessageRow } from '@/server/queries';
import { buildReport } from '@/server/reports';
import { cancelScheduled, markRead, markUnread, setMuted } from '@/server/actions/inbox';
import { setPinned } from '@/server/actions/pins';
import { sendReaction } from '@/server/actions/imessage';
import { listPending } from '@/server/actions/scheduled';
import { listMyDrafts, sendSharedDraft } from '@/server/actions/drafts';
import { ToolError, type ToolDefinition } from './protocol';
import { requireConversation } from './lookup';
import {
  CONVERSATION_ID,
  REACTIONS,
  normalizeReaction,
  phoneDigits,
  summarizeReport,
} from './refs';

/**
 * The third wave of MCP tools: what an agent needs to run the inbox end to
 * end, not just answer one thread. Reports, contact lookup by name or
 * number, older history, tapbacks, read/mute/pin, the scheduled queue and
 * shared drafts. Same rule as the others: every write goes through the
 * server action the UI uses, so permissions and access levels hold.
 */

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

function unwrap<T extends { ok: boolean }>(res: T): T {
  if (!res.ok) throw new ToolError((res as { error?: string }).error ?? 'That did not work.');
  return res;
}

function iso(d: Date | string | null | undefined): string | null {
  if (!d) return null;
  return typeof d === 'string' ? d : d.toISOString();
}

/** One message as a model should see it. Shared shape with get_conversation. */
export function messageView(m: MessageRow) {
  return {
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
    scheduledFor: iso(m.scheduledFor),
    attachments: m.attachments.map((a) => ({
      fileName: a.fileName,
      mimeType: a.mimeType,
      ...(a.isVoiceMemo ? { voiceMemo: true, transcript: a.transcript } : {}),
    })),
  };
}

async function resolveTeammate(value: string): Promise<string> {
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

export const OPS_TOOLS: ToolDefinition[] = [
  {
    name: 'get_report',
    title: 'Team report',
    description:
      'The Reports page as data: message volume, first-response and every-response times (median, p90), SLA breaches, CSAT, how much the AI did, and a per-teammate breakdown, over the last N days (default 30), optionally for one inbox. Needs the "View reports" permission and Reports switched on. Set daily=true for a per-day series.',
    inputSchema: {
      type: 'object',
      properties: {
        days: { type: 'integer', minimum: 1, maximum: 365, default: 30 },
        inboxId: { type: 'string' },
        daily: { type: 'boolean', default: false },
      },
    },
    annotations: { readOnlyHint: true },
    handler: async (args) => {
      const input = parse(
        z.object({
          days: z.number().int().min(1).max(365).default(30),
          inboxId: z.string().optional(),
          daily: z.boolean().default(false),
        }),
        args,
      );
      const me = await requireDbUser();
      const features = await getOptionalFeatures(db);
      if (!features.reports) {
        throw new ToolError(
          'Reports are switched off. An admin can turn them on in Settings → Optional features.',
        );
      }
      if (!can(me, 'reports.view')) {
        throw new ToolError('Forbidden: the "reports.view" permission is required');
      }
      const report = await buildReport({ days: input.days, inboxId: input.inboxId ?? null });
      return summarizeReport(report, { daily: input.daily });
    },
  },
  {
    name: 'find_contacts',
    title: 'Find contacts',
    description:
      'Find people by name, company, phone number (any format, e.g. "(415) 555-0100") or email. Returns each match with their addresses and most recent conversations, so you can go straight to get_conversation or get_contact. Use this when someone says "text Dana" or "what did the customer at 555-0100 say".',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', minLength: 2 },
        limit: { type: 'integer', minimum: 1, maximum: 50, default: 10 },
      },
      required: ['query'],
    },
    annotations: { readOnlyHint: true },
    handler: async (args) => {
      await requireDbUser();
      const input = parse(
        z.object({
          query: z.string().trim().min(2),
          limit: z.number().int().min(1).max(50).default(10),
        }),
        args,
      );
      const like = `%${input.query.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      const digits = phoneDigits(input.query);
      const addressMatch = digits
        ? sql`${contactIdentities.value} like ${`%${digits}%`}`
        : sql`${contactIdentities.value} ilike ${like}`;

      const [byPerson, byAddress] = await Promise.all([
        db
          .select({ id: contacts.id })
          .from(contacts)
          .where(sql`${contacts.displayName} ilike ${like} or ${contacts.company} ilike ${like}`)
          .orderBy(desc(contacts.updatedAt))
          .limit(input.limit * 2),
        db
          .selectDistinct({ id: contactIdentities.contactId })
          .from(contactIdentities)
          .where(addressMatch)
          .limit(input.limit * 2),
      ]);
      const ids = [...new Set([...byAddress, ...byPerson].map((r) => r.id))].slice(
        0,
        input.limit + 1,
      );
      if (!ids.length) return { contacts: [], truncated: false };

      const [people, convs] = await Promise.all([
        db.query.contacts.findMany({
          where: inArray(contacts.id, ids),
          columns: { id: true, displayName: true, company: true, optedOutAt: true },
          with: { identities: { columns: { kind: true, value: true } } },
        }),
        db
          .select({
            id: conversations.id,
            number: conversations.number,
            contactId: conversations.contactId,
            status: conversations.status,
            lastMessageAt: conversations.lastMessageAt,
            lastMessagePreview: conversations.lastMessagePreview,
          })
          .from(conversations)
          .where(inArray(conversations.contactId, ids))
          .orderBy(desc(conversations.lastMessageAt))
          .limit(200),
      ]);
      const order = new Map(ids.map((id, i) => [id, i]));
      people.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
      return {
        contacts: people.slice(0, input.limit).map((p) => ({
          id: p.id,
          name: p.displayName,
          company: p.company,
          optedOut: Boolean(p.optedOutAt),
          addresses: p.identities.map((i) => ({ kind: i.kind, value: i.value })),
          recentConversations: convs
            .filter((c) => c.contactId === p.id)
            .slice(0, 3)
            .map((c) => ({
              id: c.id,
              number: c.number,
              status: c.status,
              lastMessageAt: iso(c.lastMessageAt),
              lastMessagePreview: c.lastMessagePreview,
            })),
        })),
        truncated: people.length > input.limit,
      };
    },
  },
  {
    name: 'get_messages',
    title: 'Read older messages',
    description:
      'Page back through a conversation\'s history, oldest first within the page. Without "before" you get the latest page; pass the returned olderCursor as "before" to get the page above it. Use when get_conversation\'s recent messages aren\'t enough context.',
    inputSchema: {
      type: 'object',
      properties: {
        conversationId: CONVERSATION_ID,
        before: { type: 'string', description: 'olderCursor from a previous call (ISO time)' },
        limit: { type: 'integer', minimum: 1, maximum: 200, default: 50 },
      },
      required: ['conversationId'],
    },
    annotations: { readOnlyHint: true },
    handler: async (args) => {
      await requireDbUser();
      const input = parse(
        z.object({
          conversationId: z.string().min(1),
          before: z.string().datetime({ offset: true }).optional(),
          limit: z.number().int().min(1).max(200).default(50),
        }),
        args,
      );
      const conv = await requireConversation(input.conversationId);
      const page = await getMessages(conv.id, {
        before: input.before ? new Date(input.before) : undefined,
        limit: input.limit,
      });
      return {
        conversationId: conv.id,
        messages: page.messages.map(messageView),
        olderCursor: page.hasMore ? iso(page.cursor) : null,
      };
    },
  },
  {
    name: 'mark_conversation',
    title: 'Mark read, mute or pin',
    description:
      'Personal inbox housekeeping on one conversation. read=true clears the unread badge, read=false marks it unread to come back to. muted=true silences it until unmuted (it keeps receiving messages). pinned=true keeps it at the top of your list. None of these are visible to the customer.',
    inputSchema: {
      type: 'object',
      properties: {
        conversationId: CONVERSATION_ID,
        read: { type: 'boolean' },
        muted: { type: 'boolean' },
        pinned: { type: 'boolean' },
      },
      required: ['conversationId'],
    },
    annotations: { idempotentHint: true, destructiveHint: false },
    handler: async (args) => {
      const input = parse(
        z.object({
          conversationId: z.string().min(1),
          read: z.boolean().optional(),
          muted: z.boolean().optional(),
          pinned: z.boolean().optional(),
        }),
        args,
      );
      if (input.read === undefined && input.muted === undefined && input.pinned === undefined) {
        throw new ToolError('Nothing to change: pass read, muted or pinned.');
      }
      const conv = await requireConversation(input.conversationId);
      if (input.read !== undefined) {
        unwrap(input.read ? await markRead(conv.id) : await markUnread(conv.id));
      }
      if (input.muted !== undefined) unwrap(await setMuted(conv.id, input.muted));
      if (input.pinned !== undefined) unwrap(await setPinned(conv.id, input.pinned));
      return {
        conversationId: conv.id,
        ...(input.read !== undefined ? { read: input.read } : {}),
        ...(input.muted !== undefined ? { muted: input.muted } : {}),
        ...(input.pinned !== undefined ? { pinned: input.pinned } : {}),
      };
    },
  },
  {
    name: 'react_to_message',
    title: 'Tapback a message',
    description: `Send an iMessage tapback on a customer's message: ${REACTIONS.join(', ')} (emoji like 👍 or ❤️ work too). The customer sees it. remove=true takes a tapback back. Good for acknowledging "thanks!" without a reply.`,
    inputSchema: {
      type: 'object',
      properties: {
        conversationId: CONVERSATION_ID,
        messageId: { type: 'string', description: 'From get_conversation or get_messages' },
        reaction: { type: 'string', description: REACTIONS.join(' | ') },
        remove: { type: 'boolean', default: false },
      },
      required: ['conversationId', 'messageId', 'reaction'],
    },
    annotations: { destructiveHint: false, openWorldHint: true },
    reachesCustomer: true,
    handler: async (args) => {
      const input = parse(
        z.object({
          conversationId: z.string().min(1),
          messageId: z.string().min(1),
          reaction: z.string().min(1),
          remove: z.boolean().default(false),
        }),
        args,
      );
      const reaction = normalizeReaction(input.reaction);
      if (!reaction) {
        throw new ToolError(
          `"${input.reaction}" isn't a tapback. Use one of: ${REACTIONS.join(', ')}.`,
        );
      }
      const conv = await requireConversation(input.conversationId);
      const target = await db.query.messages.findFirst({
        where: and(eq(messages.id, input.messageId), eq(messages.conversationId, conv.id)),
        columns: { id: true, isPrivateNote: true },
      });
      if (!target) throw new ToolError(`No message "${input.messageId}" in that conversation.`);
      if (target.isPrivateNote) throw new ToolError('Internal notes cannot get tapbacks.');
      unwrap(
        await sendReaction({
          conversationId: conv.id,
          messageId: target.id,
          reaction: input.remove ? `-${reaction}` : reaction,
        }),
      );
      return { conversationId: conv.id, messageId: target.id, reaction, removed: input.remove };
    },
  },
  {
    name: 'list_scheduled',
    title: 'List what is scheduled',
    description:
      'Everything waiting on a timer across the workspace: scheduled replies (kind "send", cancel with cancel_message), follow-ups (kind "reminder") and snoozes (kind "snooze"), soonest first.',
    inputSchema: {
      type: 'object',
      properties: { kind: { type: 'string', enum: ['send', 'reminder', 'snooze'] } },
    },
    annotations: { readOnlyHint: true },
    handler: async (args) => {
      const { kind } = parse(
        z.object({ kind: z.enum(['send', 'reminder', 'snooze']).optional() }),
        args,
      );
      const items = await listPending();
      return {
        items: items
          .filter((i) => !kind || i.kind === kind)
          .map((i) => ({
            kind: i.kind,
            ...(i.kind === 'send' ? { messageId: i.id } : {}),
            conversationId: i.conversationId,
            conversation: i.conversationName,
            body: i.body,
            dueAt: i.dueAt,
          })),
      };
    },
  },
  {
    name: 'cancel_message',
    title: 'Cancel a scheduled or just-sent reply',
    description:
      'Stop a reply before it reaches the customer: a scheduled message, or one still inside the undo window right after send_reply. Only the person who wrote it can cancel it. Fails with "Too late" once it has gone out.',
    inputSchema: {
      type: 'object',
      properties: {
        messageId: { type: 'string', description: 'From send_reply or list_scheduled' },
      },
      required: ['messageId'],
    },
    annotations: { destructiveHint: true, idempotentHint: false },
    handler: async (args) => {
      const { messageId } = parse(z.object({ messageId: z.string().min(1) }), args);
      unwrap(await cancelScheduled(messageId));
      return { messageId, cancelled: true };
    },
  },
  {
    name: 'list_drafts',
    title: 'List drafts',
    description:
      'Your unsent drafts, plus drafts teammates shared for approval (shared=true). Send a shared draft with send_shared_draft, or read the thread first with get_conversation.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
    handler: async () => {
      const me = await requireDbUser();
      const [mine, shared] = await Promise.all([
        listMyDrafts(),
        db
          .select({
            conversationId: drafts.conversationId,
            number: conversations.number,
            title: conversations.title,
            body: drafts.body,
            authorId: drafts.userId,
            authorName: users.name,
            sharedAt: drafts.sharedAt,
          })
          .from(drafts)
          .innerJoin(conversations, eq(conversations.id, drafts.conversationId))
          .innerJoin(users, eq(users.id, drafts.userId))
          .where(and(isNotNull(drafts.sharedAt), sql`length(btrim(${drafts.body})) > 0`))
          .orderBy(desc(drafts.sharedAt))
          .limit(100),
      ]);
      return {
        mine: mine
          .filter((d) => d.body.trim())
          .map((d) => ({
            conversationId: d.conversationId,
            conversation: d.conversationTitle,
            body: d.body,
            isInternalNote: d.isPrivateNote,
            updatedAt: iso(d.updatedAt),
          })),
        sharedForApproval: shared.map((d) => ({
          conversationId: d.conversationId,
          number: d.number,
          conversation: d.title,
          body: d.body,
          author: { id: d.authorId, name: d.authorName, isMe: d.authorId === me.id },
          sharedAt: iso(d.sharedAt),
        })),
      };
    },
  },
  {
    name: 'send_shared_draft',
    title: 'Approve and send a shared draft',
    description:
      'Send a draft a teammate shared for approval, exactly as written. It goes out under your name with "drafted by" credit to the author, through the normal undo window. author is the teammate\'s id, email or name (see list_drafts).',
    inputSchema: {
      type: 'object',
      properties: { conversationId: CONVERSATION_ID, author: { type: 'string' } },
      required: ['conversationId', 'author'],
    },
    annotations: { destructiveHint: false, openWorldHint: true },
    reachesCustomer: true,
    handler: async (args) => {
      const input = parse(
        z.object({ conversationId: z.string().min(1), author: z.string().min(1) }),
        args,
      );
      const conv = await requireConversation(input.conversationId);
      const authorId = await resolveTeammate(input.author);
      const res = unwrap(await sendSharedDraft(conv.id, authorId));
      return {
        conversationId: conv.id,
        messageId: (res as { messageId?: string }).messageId ?? null,
        queued: true,
      };
    },
  },
];
