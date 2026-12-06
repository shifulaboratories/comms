import 'server-only';
import { desc, inArray, sql } from '@comms/db';
import { conversations, messages, contacts, contactIdentities } from '@comms/db';
import { db } from '@/server/db';

/** The conversations a search matches, most recent first. Shared with the list. */
export async function findSearchMatches(q: string, limit: number) {
  // A phone number or email typed with its punctuation still finds the person.
  const digits = q.replace(/[^0-9]/g, '');
  const address = digits.length >= 4 && /^[\d\s()+.-]+$/.test(q) ? digits : q.toLowerCase();

  const [msgMatches, contactMatches, identityMatches] = await Promise.all([
    db
      .selectDistinct({ id: messages.conversationId })
      .from(messages)
      .where(
        sql`to_tsvector('english', coalesce(${messages.body}, '')) @@ websearch_to_tsquery('english', ${q})`,
      )
      .limit(100),
    db
      .selectDistinct({ id: contacts.id })
      .from(contacts)
      .where(sql`${contacts.displayName} % ${q} OR ${contacts.displayName} ILIKE ${'%' + q + '%'}`)
      .limit(100),
    db
      .selectDistinct({ id: contactIdentities.contactId })
      .from(contactIdentities)
      .where(sql`${contactIdentities.value} ILIKE ${'%' + address + '%'}`)
      .limit(100),
  ]);

  const convIds = msgMatches.map((m) => m.id);
  const contactIds = [...contactMatches.map((c) => c.id), ...identityMatches.map((c) => c.id)];

  const conds = [
    sql`${conversations.title} % ${q}`,
    sql`${conversations.title} ILIKE ${'%' + q + '%'}`,
  ];
  if (convIds.length) conds.push(inArray(conversations.id, convIds));
  if (contactIds.length) conds.push(inArray(conversations.contactId, contactIds));

  const rows = await db.query.conversations.findMany({
    where: sql.join(
      conds.map((c) => sql`(${c})`),
      sql` OR `,
    ),
    orderBy: [desc(conversations.lastMessageAt)],
    limit,
    with: { contact: { columns: { displayName: true } } },
  });
  return rows;
}
