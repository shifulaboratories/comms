'use server';

import { revalidatePath } from 'next/cache';
import {
  and,
  asc,
  count,
  desc,
  eq,
  inArray,
  isNull,
  campaigns,
  campaignRecipients,
  campaignSubscriptions,
  contacts,
  conversations,
  conversationTags,
  messages,
  getOptionalFeatures,
  recordConsent,
} from '@comms/db';
import {
  enqueueMaintenance,
  optInRequestText,
  outboundQueue,
  renderCampaignBody,
} from '@comms/core';
import { db } from '@/server/db';
import { getOrgSettings } from '@/server/settings';
import {
  assertMayMessageCustomers,
  requirePermission,
  requirePermissionForRead,
} from '@/lib/session';
import { sendMessage } from '@/server/actions/inbox';

type Result = { ok: true } | { ok: false; error: string };

async function guard(write = true) {
  const user = write
    ? await requirePermission('campaigns.manage')
    : await requirePermissionForRead('campaigns.manage');
  if (!(await getOptionalFeatures(db)).campaigns) {
    throw new Error('Campaigns are switched off (Settings → Workspace → Optional features).');
  }
  return user;
}

// ---------------------------------------------------------------------------
// Audience

/** Contact ids a campaign would reach right now. */
async function eligibleContactIds(tagIds: string[]): Promise<string[]> {
  const subscribed = await db
    .select({ contactId: campaignSubscriptions.contactId })
    .from(campaignSubscriptions)
    .innerJoin(contacts, eq(contacts.id, campaignSubscriptions.contactId))
    .where(and(eq(campaignSubscriptions.status, 'subscribed'), isNull(contacts.optedOutAt)));
  const ids = subscribed.map((s) => s.contactId);
  if (!tagIds.length || !ids.length) return ids;
  const tagged = await db
    .selectDistinct({ contactId: conversations.contactId })
    .from(conversationTags)
    .innerJoin(conversations, eq(conversations.id, conversationTags.conversationId))
    .where(and(inArray(conversationTags.tagId, tagIds), inArray(conversations.contactId, ids)));
  const keep = new Set(tagged.map((t) => t.contactId));
  return ids.filter((id) => keep.has(id));
}

export async function previewAudience(tagIds: string[]): Promise<{ count: number }> {
  await guard(false);
  return { count: (await eligibleContactIds(tagIds)).length };
}

/** What the first recipient will actually see. */
export async function previewMessage(input: {
  body: string;
  includeOptOutText: boolean;
}): Promise<{ text: string }> {
  await guard(false);
  const org = (await getOrgSettings()).orgName || 'Our team';
  return {
    text: renderCampaignBody(input.body, { name: 'Jordan Blake', org }, input.includeOptOutText),
  };
}

// ---------------------------------------------------------------------------
// Campaigns

export interface CampaignRow {
  id: string;
  name: string;
  status: string;
  body: string;
  inboxId: string;
  scheduledFor: Date | null;
  startedAt: Date | null;
  finishedAt: Date | null;
  createdAt: Date;
  stats: { queued: number; skipped: number; failed: number; replied: number; delivered: number };
}

export async function listCampaigns(): Promise<CampaignRow[]> {
  await guard(false);
  const rows = await db.query.campaigns.findMany({
    orderBy: [desc(campaigns.createdAt)],
    limit: 100,
  });
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);

  const statusCounts = await db
    .select({
      campaignId: campaignRecipients.campaignId,
      status: campaignRecipients.status,
      n: count(),
    })
    .from(campaignRecipients)
    .where(inArray(campaignRecipients.campaignId, ids))
    .groupBy(campaignRecipients.campaignId, campaignRecipients.status);
  const delivered = await db
    .select({ campaignId: campaignRecipients.campaignId, n: count() })
    .from(campaignRecipients)
    .innerJoin(messages, eq(messages.id, campaignRecipients.messageId))
    .where(
      and(
        inArray(campaignRecipients.campaignId, ids),
        inArray(messages.status, ['sent', 'delivered', 'read']),
      ),
    )
    .groupBy(campaignRecipients.campaignId);
  const repliedRows = await db
    .select({ campaignId: campaignRecipients.campaignId, repliedAt: campaignRecipients.repliedAt })
    .from(campaignRecipients)
    .where(inArray(campaignRecipients.campaignId, ids));

  return rows.map((r) => {
    const by = (s: string) =>
      Number(statusCounts.find((c) => c.campaignId === r.id && c.status === s)?.n ?? 0);
    return {
      id: r.id,
      name: r.name,
      status: r.status,
      body: r.body,
      inboxId: r.inboxId,
      scheduledFor: r.scheduledFor,
      startedAt: r.startedAt,
      finishedAt: r.finishedAt,
      createdAt: r.createdAt,
      stats: {
        queued: by('queued'),
        skipped: by('skipped'),
        failed: by('failed'),
        replied: repliedRows.filter((x) => x.campaignId === r.id && x.repliedAt).length,
        delivered: Number(delivered.find((d) => d.campaignId === r.id)?.n ?? 0),
      },
    };
  });
}

export async function createCampaign(input: {
  name: string;
  inboxId: string;
  body: string;
  includeOptOutText: boolean;
  audienceTagIds: string[];
  /** ISO time to send, or null to send now. */
  scheduledFor: string | null;
}): Promise<Result & { id?: string }> {
  assertMayMessageCustomers();
  const user = await guard();
  const name = input.name.trim();
  const body = input.body.trim();
  if (!name) return { ok: false, error: 'Give the campaign a name.' };
  if (!body) return { ok: false, error: 'Write the message.' };
  if (body.length > 1500) return { ok: false, error: 'Keep it under 1,500 characters.' };
  const inbox = await db.query.inboxes.findFirst({
    where: (i, { eq: e }) => e(i.id, input.inboxId),
  });
  if (!inbox) return { ok: false, error: 'Pick the number to send from.' };

  const when = input.scheduledFor ? new Date(input.scheduledFor) : new Date();
  if (Number.isNaN(when.getTime())) return { ok: false, error: 'That send time is not valid.' };
  const audience = await eligibleContactIds(input.audienceTagIds);
  if (!audience.length) {
    return { ok: false, error: 'Nobody in that audience has subscribed yet.' };
  }

  const [row] = await db
    .insert(campaigns)
    .values({
      name,
      inboxId: inbox.id,
      body,
      includeOptOutText: input.includeOptOutText,
      audienceTagIds: input.audienceTagIds,
      status: 'scheduled',
      scheduledFor: when,
      createdByUserId: user.id,
    })
    .returning({ id: campaigns.id });
  if (!row) return { ok: false, error: 'Could not save the campaign.' };

  if (!input.scheduledFor) {
    await enqueueMaintenance(
      { type: 'campaignSend', campaignId: row.id },
      { jobId: `campaign-${row.id}`, removeOnComplete: true, removeOnFail: true },
    );
  }
  revalidatePath('/campaigns');
  return { ok: true, id: row.id };
}

/**
 * Stop a campaign. Anything not yet handed to the Mac is withdrawn: the
 * delayed send jobs are removed and their messages deleted.
 */
export async function cancelCampaign(id: string): Promise<Result> {
  await guard();
  const c = await db.query.campaigns.findFirst({ where: eq(campaigns.id, id) });
  if (!c) return { ok: false, error: 'Campaign not found.' };
  if (c.status === 'cancelled') return { ok: true };
  await db.update(campaigns).set({ status: 'cancelled' }).where(eq(campaigns.id, id));
  const queued = await db
    .select({ recipientId: campaignRecipients.id, messageId: campaignRecipients.messageId })
    .from(campaignRecipients)
    .innerJoin(messages, eq(messages.id, campaignRecipients.messageId))
    .where(and(eq(campaignRecipients.campaignId, id), eq(messages.status, 'queued')));
  let withdrawn = 0;
  for (const q of queued) {
    if (!q.messageId) continue;
    const removed = await outboundQueue()
      .remove(q.messageId)
      .catch(() => 0);
    if (!removed) continue;
    await db.delete(messages).where(eq(messages.id, q.messageId));
    await db
      .update(campaignRecipients)
      .set({ status: 'skipped', reason: 'Campaign cancelled', messageId: null })
      .where(eq(campaignRecipients.id, q.recipientId));
    withdrawn += 1;
  }
  revalidatePath('/campaigns');
  return { ok: true, withdrawn } as Result;
}

// ---------------------------------------------------------------------------
// Subscribers

export interface SubscriberRow {
  contactId: string;
  name: string | null;
  status: string;
  source: string;
  subscribedAt: Date | null;
  unsubscribedAt: Date | null;
  updatedAt: Date;
  history: { status: string; source: string; at: string; note?: string | null }[];
}

export async function listSubscribers(): Promise<SubscriberRow[]> {
  await guard(false);
  const rows = await db
    .select({
      contactId: campaignSubscriptions.contactId,
      name: contacts.displayName,
      status: campaignSubscriptions.status,
      source: campaignSubscriptions.source,
      subscribedAt: campaignSubscriptions.subscribedAt,
      unsubscribedAt: campaignSubscriptions.unsubscribedAt,
      updatedAt: campaignSubscriptions.updatedAt,
      history: campaignSubscriptions.history,
    })
    .from(campaignSubscriptions)
    .innerJoin(contacts, eq(contacts.id, campaignSubscriptions.contactId))
    .orderBy(asc(campaignSubscriptions.status), desc(campaignSubscriptions.updatedAt))
    .limit(1000);
  return rows;
}

/** The consent row for one contact, for the contact panel. */
export async function getConsent(
  contactId: string,
): Promise<{ status: string | null; source: string | null }> {
  await requirePermissionForRead('campaigns.manage');
  const row = await db.query.campaignSubscriptions.findFirst({
    where: eq(campaignSubscriptions.contactId, contactId),
    columns: { status: true, source: true },
  });
  return { status: row?.status ?? null, source: row?.source ?? null };
}

/**
 * Record consent a teammate collected outside the thread (a form, a call, a
 * signed agreement). The note is required: it is the evidence.
 */
export async function setConsent(input: {
  contactId: string;
  status: 'subscribed' | 'unsubscribed';
  note: string;
}): Promise<Result> {
  const user = await guard();
  const note = input.note.trim();
  if (input.status === 'subscribed' && note.length < 4) {
    return {
      ok: false,
      error: 'Say how they gave consent — e.g. “Signed up on our website form, 3 Dec”.',
    };
  }
  const contact = await db.query.contacts.findFirst({
    where: eq(contacts.id, input.contactId),
    columns: { optedOutAt: true },
  });
  if (!contact) return { ok: false, error: 'Contact not found.' };
  if (input.status === 'subscribed' && contact.optedOutAt) {
    return {
      ok: false,
      error: 'They replied STOP. Only they can opt back in, by texting START or JOIN.',
    };
  }
  await recordConsent(db, {
    contactId: input.contactId,
    status: input.status,
    source: 'manual',
    userId: user.id,
    note: note || null,
  });
  revalidatePath('/campaigns');
  return { ok: true };
}

/** Double opt-in: text them the question; a YES subscribes them. */
export async function requestOptIn(contactId: string): Promise<Result> {
  assertMayMessageCustomers();
  const user = await guard();
  const existing = await db.query.campaignSubscriptions.findFirst({
    where: eq(campaignSubscriptions.contactId, contactId),
  });
  if (existing?.status === 'subscribed') return { ok: false, error: 'Already subscribed.' };
  if (existing?.status === 'unsubscribed' && existing.source === 'stop') {
    return { ok: false, error: 'They replied STOP. Only they can opt back in.' };
  }
  const conv = await db.query.conversations.findFirst({
    where: and(eq(conversations.contactId, contactId), eq(conversations.isGroup, false)),
    orderBy: [desc(conversations.lastMessageAt)],
  });
  if (!conv) return { ok: false, error: 'You need a conversation with them first.' };

  const org = (await getOrgSettings()).orgName || 'Our team';
  const sent = await sendMessage({ conversationId: conv.id, body: optInRequestText(org) });
  if (!sent.ok) return sent;
  await recordConsent(db, {
    contactId,
    status: 'pending',
    source: 'double_opt_in',
    userId: user.id,
    messageId: sent.messageId,
  });
  revalidatePath('/campaigns');
  return { ok: true };
}

/** People with a 1:1 conversation who have no consent record yet — candidates to ask. */
export async function listUnaskedContacts(
  term: string,
): Promise<{ id: string; name: string | null }[]> {
  await guard(false);
  const q = term.trim();
  const rows = await db
    .selectDistinct({ id: contacts.id, name: contacts.displayName })
    .from(contacts)
    .innerJoin(conversations, eq(conversations.contactId, contacts.id))
    .leftJoin(campaignSubscriptions, eq(campaignSubscriptions.contactId, contacts.id))
    .where(
      and(
        isNull(campaignSubscriptions.id),
        isNull(contacts.optedOutAt),
        eq(conversations.isGroup, false),
      ),
    )
    .limit(500);
  const filtered = q
    ? rows.filter((r) => (r.name ?? '').toLowerCase().includes(q.toLowerCase()))
    : rows;
  return filtered.slice(0, 20);
}
