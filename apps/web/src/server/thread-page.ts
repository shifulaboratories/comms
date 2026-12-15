import 'server-only';
import { isAiConfigured } from '@comms/ai';
import {
  getConversation,
  getMessages,
  getScheduledSends,
  listAgents,
  listTags,
  listMacros,
  listInboxes,
  getConnectionForInbox,
  getPersonContext,
  getThreadMedia,
  getIntroContext,
  getGroupParticipants,
  myPinnedConversationIds,
  getMemory,
} from '@/server/queries';
import { getSetting } from '@/server/settings';
import { slaAtRisk } from '@/server/sla';
import { resolveSignature } from '@/server/signature';
import { toThreadMessage } from '@/server/thread-messages';
import { getMyDraft, listSharedDrafts } from '@/server/actions/drafts';
import type { NudgeData } from '@/components/inbox/nudge-banner';
import type { ThreadPageData } from '@/components/inbox/thread-view';
import { can, type CurrentDbUser } from '@/lib/session';
import { extractSelfIntroduction } from '@/lib/intro';
import { DEFAULT_BUSINESS_HOURS, type BusinessHours } from '@/lib/availability';
import { toMacroOption } from '@/lib/macro-options';
import { addressFromChatGuid, conversationName, formatAddress } from '@/lib/naming';

/**
 * Everything the conversation screen needs, as data (see `ThreadPageData`).
 * The page renders it; `fetchThreadPage` hands the same thing to the browser
 * so it can draw a thread without a page render.
 */
export async function loadThreadPage(
  conversationId: string,
  user: CurrentDbUser,
): Promise<ThreadPageData | null> {
  const conversation = await getConversation(conversationId);
  if (!conversation) return null;

  const [
    thread,
    scheduled,
    agents,
    tags,
    macros,
    inboxes,
    connection,
    draft,
    person,
    media,
    intro,
    sharedDrafts,
    hoursSetting,
    signature,
    participants,
    pinnedIds,
    memory,
  ] = await Promise.all([
    getMessages(conversationId),
    getScheduledSends(conversationId),
    listAgents(),
    listTags(),
    listMacros(),
    listInboxes(),
    getConnectionForInbox(conversation.inboxId, conversation),
    getMyDraft(conversationId),
    getPersonContext(conversationId, conversation.contactId),
    getThreadMedia(conversationId),
    getIntroContext(conversationId, conversation.contactId),
    listSharedDrafts(conversationId),
    getSetting<Partial<BusinessHours>>('business_hours'),
    resolveSignature(user.id, conversation.inboxId),
    conversation.isGroup ? getGroupParticipants(conversationId) : Promise.resolve([]),
    myPinnedConversationIds(user.id),
    getMemory(conversationId, conversation.isGroup ? null : conversation.contactId),
  ]);

  // Tapbacks, typing indicators and edits all require the BlueBubbles Private
  // API; hide the affordances entirely when the Mac can't deliver them.
  const canReact = Boolean(connection?.capabilities?.privateApi);

  const contactName = conversationName({
    contactName: conversation.contact?.displayName,
    contactAddress: conversation.contact?.identities?.[0]?.value,
    chatGuid: conversation.providerChatGuid,
    title: conversation.title,
    isGroup: conversation.isGroup,
    // An unnamed group reads as its members rather than "Group conversation".
    // Only this page has them loaded; the list pane doesn't, and paying for
    // the join on every row is not worth it there.
    participants: participants.map((p) => p.name ?? p.rawAddress ?? p.address),
  });
  const contactIdentities =
    conversation.contact?.identities
      ?.map((i) => formatAddress(i.rawValue ?? i.value) ?? i.value)
      .filter((v): v is string => Boolean(v)) ?? [];
  const aiEnabled = await isAiConfigured();
  const meta = conversation.metadata as {
    ai?: { summary?: string; topic?: string; sentiment?: string; draft?: string };
    nudge?: { excerpt?: string; dueAt?: string; dismissedAt?: string };
  } | null;
  const ai = meta?.ai;
  const nudge: NudgeData | null =
    meta?.nudge?.excerpt && meta.nudge.dueAt && !meta.nudge.dismissedAt
      ? { excerpt: meta.nudge.excerpt, dueAt: meta.nudge.dueAt }
      : null;

  // Instant Intro: only while the contact is unnamed — the moment they have a
  // name, the person card answers "who is this" better than inference can.
  const isUnknown = !conversation.isGroup && !conversation.contact?.displayName?.trim();
  const introduction = isUnknown ? extractSelfIntroduction(intro.firstInboundBody) : null;
  const rawAddress =
    conversation.contact?.identities?.[0]?.rawValue ??
    conversation.contact?.identities?.[0]?.value ??
    addressFromChatGuid(conversation.providerChatGuid);

  const businessHours: BusinessHours = { ...DEFAULT_BUSINESS_HOURS, ...(hoursSetting ?? {}) };
  const multipleInboxes = inboxes.length > 1;

  return {
    conversationId: conversation.id,
    number: conversation.number,
    name: contactName,
    status: conversation.status,
    muted: Boolean(conversation.mutedAt),
    pinned: pinnedIds.includes(conversation.id),
    nudge,
    shell: {
      macros: macros.map((m) =>
        toMacroOption(m, {
          agents: new Map(agents.map((a) => [a.id, a.name ?? a.email])),
          tags: new Map(tags.map((t) => [t.id, t.name])),
        }),
      ),
      aiEnabled,
      aiDraft: ai?.draft ?? null,
      initialDraft: draft,
      canReact,
      sharedDrafts: sharedDrafts.map((d) => ({
        authorUserId: d.authorUserId,
        authorName: d.authorName,
        body: d.body,
        sharedAt: d.sharedAt.toISOString(),
        mine: d.mine,
      })),
      isAdmin: can(user, 'workspace.manage'),
      businessHours,
      signaturePreview: signature,
      viaInbox:
        multipleInboxes && conversation.inbox
          ? { name: conversation.inbox.name, color: conversation.inbox.color }
          : null,
      messages: thread.messages.map(toThreadMessage),
      hasEarlier: thread.hasMore,
      earlierCursor: thread.cursor?.toISOString() ?? null,
    },
    gallery: {
      photos: media.photos.map((p) => ({ ...p, at: p.at.toISOString() })),
      files: media.files.map((f) => ({ ...f, at: f.at.toISOString() })),
      links: media.links.map((l) => ({ ...l, at: l.at.toISOString() })),
    },
    schedule: {
      scheduledSends: scheduled.map((m) => ({
        id: m.id,
        body: m.body,
        dueAt: m.dueAt!.toISOString(),
      })),
      followUpAt: conversation.followUpAt?.toISOString() ?? null,
      snoozedUntil:
        conversation.status === 'snoozed'
          ? (conversation.snoozedUntil?.toISOString() ?? null)
          : null,
    },
    intro: isUnknown
      ? {
          contactId: conversation.contactId,
          address: formatAddress(rawAddress),
          rawAddress,
          conversationCount: intro.conversationCount,
          introducedName: introduction?.name ?? null,
          introducedCompany: introduction?.company ?? null,
          optedOut: Boolean(conversation.contact?.optedOutAt),
        }
      : null,
    ticket: {
      conversation: {
        id: conversation.id,
        status: conversation.status,
        priority: conversation.priority,
        assigneeId: conversation.assigneeId,
        contactName,
        contactIdentities: contactIdentities.length
          ? contactIdentities
          : // Fall back to the address in the chat GUID rather than claiming
            // we have no contact info for a thread we can clearly reply to.
            [formatAddress(addressFromChatGuid(conversation.providerChatGuid))].filter(
              (v): v is string => Boolean(v),
            ),
        inboxId: conversation.inboxId,
        inboxName: conversation.inbox?.name ?? 'Inbox',
        tagIds: conversation.tags?.map((t) => t.tag.id) ?? [],
        isGroup: conversation.isGroup,
      },
      participants,
      contact: conversation.contact
        ? {
            id: conversation.contact.id,
            notes: conversation.contact.notes,
            company: conversation.contact.company,
            attributes: conversation.contact.attributes ?? {},
          }
        : null,
      canManageTags: can(user, 'workspace.manage'),
      canRenameInbox: can(user, 'inboxes.manage'),
      memory: aiEnabled ? memory : undefined,
      person: {
        name: contactName,
        avatarUrl: conversation.contact?.avatarUrl ?? null,
        addresses: person.addresses,
        lastMessageAt: person.lastMessageAt?.toISOString() ?? null,
        lastInboundAt: person.lastInboundAt?.toISOString() ?? null,
        firstMessageAt: person.firstMessageAt?.toISOString() ?? null,
        totalMessages: person.totalMessages,
        recentMessages: person.recentMessages,
        photos: person.photos,
        photoCount: person.photoCount,
        isGroup: conversation.isGroup,
        contactId: conversation.contactId,
      },
      agents: agents.map((a) => ({ id: a.id, name: a.name, email: a.email })),
      allTags: tags.map((t) => ({ id: t.id, name: t.name, color: t.color })),
      ai: ai ? { summary: ai.summary, topic: ai.topic, sentiment: ai.sentiment } : null,
      sla: {
        nextResponseDueAt: conversation.nextResponseDueAt,
        slaBreachedAt: conversation.slaBreachedAt,
        csatScore: conversation.csatScore,
        atRisk: conversation.slaBreachedAt
          ? false
          : await slaAtRisk(conversation.nextResponseDueAt),
      },
    },
  };
}
