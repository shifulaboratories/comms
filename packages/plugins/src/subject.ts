import { contactIdentities, contacts, eq, getDb } from '@comms/db';
import type { ContactPayload, Subject } from '@comms/plugin-sdk';

/** Everything Comms knows about a contact, in the SDK's shape. */
export async function contactPayload(contactId: string): Promise<ContactPayload | null> {
  const db = getDb();
  const [c] = await db.select().from(contacts).where(eq(contacts.id, contactId)).limit(1);
  if (!c) return null;
  const ids = await db
    .select({ kind: contactIdentities.kind, value: contactIdentities.value })
    .from(contactIdentities)
    .where(eq(contactIdentities.contactId, contactId));
  return {
    id: c.id,
    name: c.displayName?.trim() || null,
    company: c.company?.trim() || null,
    emails: [...new Set(ids.filter((i) => i.kind === 'email').map((i) => i.value.toLowerCase()))],
    phones: [...new Set(ids.filter((i) => i.kind === 'phone').map((i) => i.value))],
    attributes: c.attributes ?? {},
  };
}

export async function subjectForContact(
  contactId: string,
  conversationId: string | null = null,
): Promise<Subject | null> {
  const c = await contactPayload(contactId);
  if (!c) return null;
  return {
    contactId: c.id,
    name: c.name,
    company: c.company,
    emails: c.emails,
    phones: c.phones,
    conversationId,
  };
}
