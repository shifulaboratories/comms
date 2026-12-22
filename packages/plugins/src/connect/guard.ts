import {
  and,
  connectConnections,
  connectMessages,
  contacts,
  conversations,
  eq,
  getDb,
  gte,
  isNull,
  lt,
  messages,
  ne,
  sql,
} from '@comms/db';
import { limitsOf } from './store.js';
import type { ConnectSettings } from './types.js';

type Tx = Pick<ReturnType<typeof getDb>, 'select'>;

const DAY = 24 * 60 * 60_000;
/** Fewer openers than this say nothing about the reply rate. */
const MIN_SAMPLE = 20;

/**
 * May another system text this person right now?
 *
 * An iMessage number is a person's Apple ID, and Apple switches off the ones
 * that text many strangers who don't answer, which is exactly what a CRM
 * workflow does when pointed at a cold list. So people who have written to us
 * can always be answered, and first messages to everyone else are rationed.
 * Limits count per inbox (the number at risk), across all its connections.
 *
 * Returns the reason to refuse, or null.
 */
export async function refusalFor(
  tx: Tx,
  input: {
    inboxId: string;
    settings: ConnectSettings;
    /** Null when we have never talked to them. */
    conversation: { id: string; lastInboundAt: Date | null } | null;
    now?: number;
  },
): Promise<{ refusal: string | null; opener: boolean }> {
  const limits = limitsOf(input.settings);
  const now = input.now ?? Date.now();
  const conv = input.conversation;
  if (conv?.lastInboundAt) return { refusal: null, opener: false };

  let sent = 0;
  if (conv) {
    // Anything we ever received counts, even if the summary column missed it.
    const [n] = await tx
      .select({
        sent: sql<number>`count(distinct coalesce(${messages.metadata} -> 'connect' ->> 'externalId', ${messages.id})) filter (where ${messages.direction} = 'outbound' and ${messages.status} <> 'failed')::int`,
        received: sql<number>`count(*) filter (where ${messages.direction} = 'inbound')::int`,
      })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conv.id),
          eq(messages.isPrivateNote, false),
          ne(messages.authorType, 'system'),
          isNull(messages.reactionType),
        ),
      );
    if (n?.received) return { refusal: null, opener: false };
    sent = n?.sent ?? 0;
  }
  if (sent >= limits.maxUnanswered)
    return {
      opener: false,
      refusal: `Not sent: they haven’t answered the last ${sent === 1 ? 'text' : `${sent} texts`}. Comms waits for a reply before sending more.`,
    };
  if (sent > 0) return { refusal: null, opener: false };

  const openers = (from: number, to: number) =>
    and(
      eq(connectConnections.inboxId, input.inboxId),
      eq(connectMessages.opener, true),
      isNull(connectMessages.error),
      gte(connectMessages.createdAt, new Date(from)),
      lt(connectMessages.createdAt, new Date(to)),
    );

  const [today] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(connectMessages)
    .innerJoin(connectConnections, eq(connectConnections.id, connectMessages.connectionId))
    .where(openers(now - DAY, now + DAY));
  if ((today?.n ?? 0) >= limits.newContactsPerDay)
    return {
      opener: true,
      refusal: `Not sent: the limit of ${limits.newContactsPerDay} new people a day is reached. It protects your number from being blocked by Apple.`,
    };

  if (limits.minReplyRate > 0) {
    const [rate] = await tx
      .select({
        n: sql<number>`count(distinct ${conversations.id})::int`,
        // STOP is an answer, but not one that says "keep going".
        replied: sql<number>`count(distinct ${conversations.id}) filter (where ${conversations.lastInboundAt} is not null and ${contacts.optedOutAt} is null)::int`,
      })
      .from(connectMessages)
      .innerJoin(connectConnections, eq(connectConnections.id, connectMessages.connectionId))
      .innerJoin(conversations, eq(conversations.id, connectMessages.conversationId))
      .leftJoin(contacts, eq(contacts.id, conversations.contactId))
      // A day to answer before silence counts, two weeks before it is forgiven.
      .where(openers(now - 14 * DAY, now - DAY));
    const n = rate?.n ?? 0;
    const pct = n ? Math.floor((100 * (rate?.replied ?? 0)) / n) : 100;
    if (n >= MIN_SAMPLE && pct < limits.minReplyRate)
      return {
        opener: true,
        refusal: `Not sent: only ${pct}% of the new people texted lately have replied (${limits.minReplyRate}% needed). First texts are paused to protect your number.`,
      };
  }
  return { refusal: null, opener: true };
}
