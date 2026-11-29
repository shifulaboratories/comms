import {
  classifyConsentKeyword,
  enqueueMaintenance,
  enqueueOutbound,
  helpText,
  logger,
  newTempGuid,
  nextSendTime,
  optInConfirmationText,
  publishEvent,
  renderCampaignBody,
} from '@comms/core';
import {
  getDb,
  eq,
  and,
  desc,
  gte,
  inArray,
  isNull,
  lte,
  appSettings,
  campaigns,
  campaignRecipients,
  campaignSubscriptions,
  channelConnections,
  contacts,
  conversations,
  conversationTags,
  messages,
  getOptionalFeatures,
  recordConsent as recordConsentIn,
} from '@comms/db';

const log = logger.child({ module: 'campaigns' });

type ConsentInput = Parameters<typeof recordConsentIn>[1];
const recordConsent = (input: ConsentInput) => recordConsentIn(getDb(), input);

async function orgName(): Promise<string> {
  const row = await getDb().query.appSettings.findFirst({ where: eq(appSettings.key, 'org') });
  return ((row?.value as { orgName?: string } | undefined)?.orgName ?? '').trim() || 'Our team';
}

async function workspaceTimeZone(): Promise<string> {
  const row = await getDb().query.appSettings.findFirst({
    where: eq(appSettings.key, 'business_hours'),
  });
  return (row?.value as { timezone?: string } | undefined)?.timezone || 'UTC';
}

async function timelineEvent(conversationId: string, body: string): Promise<void> {
  await getDb().insert(messages).values({
    conversationId,
    direction: 'outbound',
    authorType: 'system',
    body,
    status: 'sent',
    sentAt: new Date(),
  });
}

async function autoReply(conversationId: string, connectionId: string, body: string) {
  const [msg] = await getDb()
    .insert(messages)
    .values({
      conversationId,
      direction: 'outbound',
      authorType: 'system',
      body,
      status: 'queued',
      tempGuid: newTempGuid(),
      metadata: { autoReply: 'true', rule: 'campaign consent' },
    })
    .returning({ id: messages.id });
  if (msg) await enqueueOutbound({ messageId: msg.id, conversationId, connectionId });
}

/**
 * STOP always revokes marketing consent — whether or not campaigns are
 * switched on today, so turning the feature back on later can never resurrect
 * someone who said no.
 */
export async function revokeConsentOnStop(contactId: string, messageId: string): Promise<void> {
  const sub = await getDb().query.campaignSubscriptions.findFirst({
    where: eq(campaignSubscriptions.contactId, contactId),
  });
  if (!sub || sub.status === 'unsubscribed') return;
  await recordConsent({ contactId, status: 'unsubscribed', source: 'stop', messageId });
}

/**
 * The campaign layer of inbound handling: JOIN / YES / HELP, and marking
 * campaign replies. Only runs while the Campaigns feature is on.
 */
export async function handleCampaignInbound(input: {
  conversationId: string;
  connectionId: string;
  contactId: string;
  messageId: string;
  text: string | null;
}): Promise<void> {
  const db = getDb();
  if (!(await getOptionalFeatures(db)).campaigns) return;

  const sub = await db.query.campaignSubscriptions.findFirst({
    where: eq(campaignSubscriptions.contactId, input.contactId),
  });
  const keyword = classifyConsentKeyword(input.text, { pending: sub?.status === 'pending' });

  if (keyword === 'join' || keyword === 'yes') {
    if (sub?.status !== 'subscribed') {
      await recordConsent({
        contactId: input.contactId,
        status: 'subscribed',
        source: keyword === 'yes' ? 'double_opt_in' : 'keyword',
        messageId: input.messageId,
      });
      // An explicit "subscribe me" also lifts an old carrier STOP — it is
      // the newer, clearer instruction.
      await db.update(contacts).set({ optedOutAt: null }).where(eq(contacts.id, input.contactId));
      await timelineEvent(
        input.conversationId,
        `Subscribed to campaigns (replied ${keyword.toUpperCase()})`,
      );
      await autoReply(
        input.conversationId,
        input.connectionId,
        optInConfirmationText(await orgName()),
      );
    }
    return;
  }

  if (keyword === 'help' && sub) {
    // Only for people in the campaign programme: on a support desk "help" is
    // usually the start of a real question, not a keyword.
    await autoReply(input.conversationId, input.connectionId, helpText(await orgName()));
    return;
  }

  // Not a keyword: if a campaign reached them in the last week, this is a reply to it.
  const since = new Date(Date.now() - 7 * 24 * 3600_000);
  const recent = await db.query.campaignRecipients.findFirst({
    where: and(
      eq(campaignRecipients.contactId, input.contactId),
      eq(campaignRecipients.status, 'queued'),
      isNull(campaignRecipients.repliedAt),
      gte(campaignRecipients.updatedAt, since),
    ),
    orderBy: [desc(campaignRecipients.updatedAt)],
  });
  if (recent) {
    await db
      .update(campaignRecipients)
      .set({ repliedAt: new Date() })
      .where(eq(campaignRecipients.id, recent.id));
  }
}

/** Kick off campaigns whose scheduled time has come. */
export async function startDueCampaigns(): Promise<void> {
  const db = getDb();
  if (!(await getOptionalFeatures(db)).campaigns) return;
  const due = await db
    .select({ id: campaigns.id })
    .from(campaigns)
    .where(and(eq(campaigns.status, 'scheduled'), lte(campaigns.scheduledFor, new Date())));
  for (const c of due) {
    await enqueueMaintenance(
      { type: 'campaignSend', campaignId: c.id },
      { jobId: `campaign-${c.id}`, removeOnComplete: true, removeOnFail: true },
    );
  }
}

/**
 * Freeze the audience and queue one message per recipient.
 *
 * Consent is checked three times on purpose: when the audience is frozen,
 * again here per recipient, and once more by the outbound processor right
 * before the message leaves — a STOP that lands mid-campaign always wins.
 */
export async function sendCampaign(campaignId: string): Promise<void> {
  const db = getDb();
  if (!(await getOptionalFeatures(db)).campaigns) {
    log.info({ campaignId }, 'campaigns are switched off; not sending');
    return;
  }
  const campaign = await db.query.campaigns.findFirst({ where: eq(campaigns.id, campaignId) });
  if (!campaign || (campaign.status !== 'scheduled' && campaign.status !== 'sending')) return;

  // Quiet hours: 8am–9pm workspace time, or wait for the next morning.
  const now = new Date();
  const at = nextSendTime(now, await workspaceTimeZone());
  if (at.getTime() > now.getTime()) {
    await db
      .update(campaigns)
      .set({ status: 'scheduled', scheduledFor: at })
      .where(eq(campaigns.id, campaignId));
    log.info({ campaignId, at }, 'inside quiet hours; campaign rescheduled');
    return;
  }

  await db
    .update(campaigns)
    .set({ status: 'sending', startedAt: campaign.startedAt ?? now })
    .where(eq(campaigns.id, campaignId));

  const connection = await db.query.channelConnections.findFirst({
    where: eq(channelConnections.inboxId, campaign.inboxId),
  });
  if (!connection) {
    await db.update(campaigns).set({ status: 'draft' }).where(eq(campaigns.id, campaignId));
    log.warn({ campaignId }, 'inbox has no connection; campaign returned to draft');
    return;
  }

  // ---- Freeze the audience (idempotent: re-runs add nobody twice).
  const subscribed = await db
    .select({ contactId: campaignSubscriptions.contactId })
    .from(campaignSubscriptions)
    .innerJoin(contacts, eq(contacts.id, campaignSubscriptions.contactId))
    .where(and(eq(campaignSubscriptions.status, 'subscribed'), isNull(contacts.optedOutAt)));
  let audience = subscribed.map((s) => s.contactId);

  if (campaign.audienceTagIds.length && audience.length) {
    const tagged = await db
      .selectDistinct({ contactId: conversations.contactId })
      .from(conversationTags)
      .innerJoin(conversations, eq(conversations.id, conversationTags.conversationId))
      .where(
        and(
          inArray(conversationTags.tagId, campaign.audienceTagIds),
          inArray(conversations.contactId, audience),
        ),
      );
    const keep = new Set(tagged.map((t) => t.contactId));
    audience = audience.filter((id) => keep.has(id));
  }
  if (audience.length) {
    await db
      .insert(campaignRecipients)
      .values(audience.map((contactId) => ({ campaignId, contactId })))
      .onConflictDoNothing();
  }

  const pending = await db.query.campaignRecipients.findMany({
    where: and(
      eq(campaignRecipients.campaignId, campaignId),
      eq(campaignRecipients.status, 'pending'),
    ),
  });

  const org = await orgName();
  let slot = 0;
  for (const r of pending) {
    const skip = async (reason: string) =>
      db
        .update(campaignRecipients)
        .set({ status: 'skipped', reason })
        .where(eq(campaignRecipients.id, r.id));

    const [sub, contact] = await Promise.all([
      db.query.campaignSubscriptions.findFirst({
        where: eq(campaignSubscriptions.contactId, r.contactId),
      }),
      db.query.contacts.findFirst({
        where: eq(contacts.id, r.contactId),
        columns: { displayName: true, optedOutAt: true },
      }),
    ]);
    if (sub?.status !== 'subscribed') {
      await skip('No longer subscribed');
      continue;
    }
    if (contact?.optedOutAt) {
      await skip('Replied STOP');
      continue;
    }

    const conv = await db.query.conversations.findFirst({
      where: and(
        eq(conversations.contactId, r.contactId),
        eq(conversations.inboxId, campaign.inboxId),
        eq(conversations.isGroup, false),
      ),
      orderBy: [desc(conversations.lastMessageAt)],
    });
    if (!conv) {
      await skip('No conversation with them in this inbox');
      continue;
    }

    const body = renderCampaignBody(
      campaign.body,
      { name: contact?.displayName, org },
      campaign.includeOptOutText,
    );
    const [msg] = await db
      .insert(messages)
      .values({
        conversationId: conv.id,
        direction: 'outbound',
        authorType: 'agent',
        authorUserId: campaign.createdByUserId,
        body,
        status: 'queued',
        tempGuid: newTempGuid(),
        metadata: { campaignId, campaignName: campaign.name },
      })
      .returning({ id: messages.id });
    if (!msg) {
      await db
        .update(campaignRecipients)
        .set({ status: 'failed', reason: 'Could not create the message' })
        .where(eq(campaignRecipients.id, r.id));
      continue;
    }

    await db
      .update(campaignRecipients)
      .set({ status: 'queued', conversationId: conv.id, messageId: msg.id })
      .where(eq(campaignRecipients.id, r.id));
    await db
      .update(conversations)
      .set({ lastMessageAt: new Date(), lastMessagePreview: body.slice(0, 280) })
      .where(eq(conversations.id, conv.id));

    // Paced: one message every `paceSeconds`, and the outbound processor's
    // hourly/daily caps still apply on top.
    await enqueueOutbound(
      { messageId: msg.id, conversationId: conv.id, connectionId: connection.id },
      { jobId: msg.id, delay: slot * campaign.paceSeconds * 1000 },
    );
    slot += 1;
    await publishEvent({
      type: 'message.created',
      conversationId: conv.id,
      inboxId: conv.inboxId,
      messageId: msg.id,
    });
  }

  await db
    .update(campaigns)
    .set({ status: 'sent', finishedAt: new Date() })
    .where(eq(campaigns.id, campaignId));
  log.info({ campaignId, queued: slot, considered: pending.length }, 'campaign queued');
}

/** Called by the outbound processor: may this campaign message still go? */
export async function campaignSendAllowed(
  metadata: Record<string, unknown> | null | undefined,
  contactId: string | null,
): Promise<boolean> {
  if (!metadata?.campaignId) return true;
  if (!contactId) return false;
  const sub = await getDb().query.campaignSubscriptions.findFirst({
    where: eq(campaignSubscriptions.contactId, contactId),
    columns: { status: true },
  });
  return sub?.status === 'subscribed';
}
