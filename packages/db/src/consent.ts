import { eq } from 'drizzle-orm';
import type { Database } from './client.js';
import { campaignSubscriptions } from './schema/campaigns.js';

type Subscription = typeof campaignSubscriptions.$inferSelect;

/**
 * Change a contact's marketing consent, appending to its history. The one
 * write path for consent, so every change carries its evidence.
 */
export async function recordConsent(
  db: Database,
  input: {
    contactId: string;
    status: Subscription['status'];
    source: string;
    messageId?: string | null;
    userId?: string | null;
    note?: string | null;
  },
): Promise<void> {
  const now = new Date();
  const entry = {
    status: input.status,
    source: input.source,
    at: now.toISOString(),
    userId: input.userId ?? null,
    messageId: input.messageId ?? null,
    note: input.note ?? null,
  };
  const existing = await db.query.campaignSubscriptions.findFirst({
    where: eq(campaignSubscriptions.contactId, input.contactId),
  });
  const stamps = {
    ...(input.status === 'subscribed' ? { subscribedAt: now } : {}),
    ...(input.status === 'unsubscribed' ? { unsubscribedAt: now } : {}),
  };
  if (existing) {
    await db
      .update(campaignSubscriptions)
      .set({
        status: input.status,
        source: input.source,
        history: [...(existing.history ?? []), entry],
        ...stamps,
      })
      .where(eq(campaignSubscriptions.id, existing.id));
  } else {
    await db.insert(campaignSubscriptions).values({
      contactId: input.contactId,
      status: input.status,
      source: input.source,
      history: [entry],
      ...stamps,
    });
  }
}
