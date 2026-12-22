import { logger, phoneMatchKey } from '@comms/core';
import {
  and,
  asc,
  contactIdentities,
  contacts,
  eq,
  getDb,
  gt,
  inArray,
  pluginInstallations,
  pluginLinks,
  sql,
} from '@comms/db';
import type { CrmContact } from '@comms/plugin-sdk';
import { conversationLog } from './events.js';
import {
  clearLookupCache,
  getLoaded,
  loadEnabled,
  recordError,
  type LoadedPlugin,
} from './store.js';
import { subjectForContact } from './subject.js';

const log = logger.child({ module: 'plugins.crm' });

async function saveLink(
  installationId: string,
  contactId: string,
  externalId: string,
  url?: string | null,
) {
  await getDb()
    .insert(pluginLinks)
    .values({
      installationId,
      contactId,
      externalId,
      externalUrl: url ?? null,
      syncedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: [pluginLinks.installationId, pluginLinks.contactId],
      set: { externalId, externalUrl: url ?? null, syncedAt: new Date() },
    });
}

/** The CRM record linked to a contact, if one exists. */
export async function crmLinksForContact(contactId: string) {
  return getDb()
    .select({
      installationId: pluginLinks.installationId,
      pluginId: pluginInstallations.pluginId,
      externalId: pluginLinks.externalId,
      url: pluginLinks.externalUrl,
      syncedAt: pluginLinks.syncedAt,
    })
    .from(pluginLinks)
    .innerJoin(pluginInstallations, eq(pluginInstallations.id, pluginLinks.installationId))
    .where(eq(pluginLinks.contactId, contactId));
}

/**
 * Comms → CRM for one conversation: make sure the person exists in the CRM,
 * link them, and log what was said since the last time this thread was logged.
 */
export async function syncConversationToCrm(
  installationId: string,
  conversationId: string,
): Promise<'logged' | 'skipped'> {
  const l = await getLoaded(installationId);
  if (!l?.plugin.crm || !l.installation.enabled) return 'skipped';
  const built = await conversationLog(conversationId);
  const contactId = built?.conversation.contact?.id;
  if (!built || !contactId || built.conversation.isGroup) return 'skipped';
  const subject = await subjectForContact(contactId, conversationId);
  if (!subject || (!subject.emails.length && !subject.phones.length)) return 'skipped';

  try {
    const res = await l.plugin.crm.upsertContact(l.ctx, subject);
    await saveLink(installationId, contactId, res.externalId, res.url);

    if (l.plugin.crm.logConversation) {
      const markerKey = `logged:${conversationId}`;
      const since = await l.ctx.storage.get<string>(markerKey);
      const fresh = built.log.messages.filter((m) => !since || m.at > since);
      if (fresh.length) {
        await l.plugin.crm.logConversation(l.ctx, res.externalId, {
          ...built.log,
          startedAt: fresh[0]!.at,
          messages: fresh,
        });
        await l.ctx.storage.set(markerKey, fresh[fresh.length - 1]!.at, 180 * 24 * 3600);
      }
    }
    return 'logged';
  } catch (err) {
    await recordError(installationId, err);
    throw err;
  }
}

/** Comms contacts that share an email or phone with a CRM contact. */
export async function matchContacts(c: CrmContact): Promise<string[]> {
  const db = getDb();
  const emails = c.emails.map((e) => e.toLowerCase()).filter(Boolean);
  const keys = c.phones.map(phoneMatchKey).filter((k): k is string => Boolean(k));
  const ids = new Set<string>();
  if (emails.length) {
    const rows = await db
      .select({ contactId: contactIdentities.contactId })
      .from(contactIdentities)
      .where(and(eq(contactIdentities.kind, 'email'), inArray(contactIdentities.value, emails)));
    rows.forEach((r) => ids.add(r.contactId));
  }
  if (keys.length) {
    const rows = await db
      .select({ contactId: contactIdentities.contactId })
      .from(contactIdentities)
      .where(
        and(
          eq(contactIdentities.kind, 'phone'),
          inArray(sql`right(regexp_replace(${contactIdentities.value}, '\\D', '', 'g'), 10)`, keys),
        ),
      );
    rows.forEach((r) => ids.add(r.contactId));
  }
  return [...ids];
}

interface SeenRecord {
  name: string | null;
  company: string | null;
}

/**
 * Bring one CRM record's name and company into the matching Comms contacts.
 *
 * What the CRM last said is remembered per record, and only a difference from
 * that counts as an edit. Otherwise any unrelated touch of the record (a
 * logged text, a new deal) would undo a name a teammate corrected in Comms.
 *
 * `trustFirstSight` says whether a record never seen before should be applied
 * as an edit (the CRM told us it changed) or only fill in what Comms is missing.
 */
async function applyCrmContact(
  l: LoadedPlugin,
  c: CrmContact,
  contactIds: string[],
  trustFirstSight: boolean,
): Promise<number> {
  if (!contactIds.length) return 0;
  const db = getDb();
  const key = `seen:${c.externalId}`;
  const seen = await l.ctx.storage.get<SeenRecord>(key);
  const now: SeenRecord = { name: c.name?.trim() || null, company: c.company?.trim() || null };
  const edited = {
    name: seen ? seen.name !== now.name : trustFirstSight,
    company: seen ? seen.company !== now.company : trustFirstSight,
  };
  let updated = 0;
  for (const contactId of contactIds) {
    const [cur] = await db
      .select({ displayName: contacts.displayName, company: contacts.company })
      .from(contacts)
      .where(eq(contacts.id, contactId))
      .limit(1);
    if (!cur) continue;
    const patch: { displayName?: string; company?: string } = {};
    if (now.name && now.name !== cur.displayName && (edited.name || !cur.displayName?.trim()))
      patch.displayName = now.name;
    if (now.company && now.company !== cur.company && (edited.company || !cur.company?.trim()))
      patch.company = now.company;
    if (Object.keys(patch).length) {
      await db.update(contacts).set(patch).where(eq(contacts.id, contactId));
      updated++;
    }
  }
  if (!seen || edited.name || edited.company) await l.ctx.storage.set(key, now);
  return updated;
}

const LINKED_PAGE = 100;

/**
 * CRM → Comms for CRMs with no "changed since" query: re-read the people we
 * have linked, a few hundred per run. The cursor is the last link checked, so
 * each run carries on where the previous one stopped and then starts over.
 */
async function pullLinked(
  l: LoadedPlugin,
  cursor: string | null,
): Promise<{ updated: number; seen: number; cursor: string | null; hasMore: boolean }> {
  const links = await getDb()
    .select()
    .from(pluginLinks)
    .where(
      and(
        eq(pluginLinks.installationId, l.installation.id),
        cursor ? gt(pluginLinks.id, cursor) : undefined,
      ),
    )
    .orderBy(asc(pluginLinks.id))
    .limit(LINKED_PAGE);
  if (!links.length) return { updated: 0, seen: 0, cursor: null, hasMore: false };

  const records = await l.plugin.crm!.getContacts!(l.ctx, [
    ...new Set(links.map((k) => k.externalId)),
  ]);
  let updated = 0;
  for (const c of records) {
    const mine = links.filter((k) => k.externalId === c.externalId);
    // Edited after we linked them, before we first looked: still an edit.
    const changedSinceLink = Boolean(
      c.updatedAt && mine.some((k) => Date.parse(c.updatedAt!) > k.createdAt.getTime()),
    );
    updated += await applyCrmContact(
      l,
      c,
      mine.map((k) => k.contactId),
      changedSinceLink,
    );
  }
  const hasMore = links.length === LINKED_PAGE;
  return { updated, seen: records.length, cursor: hasMore ? links.at(-1)!.id : null, hasMore };
}

/**
 * CRM → Comms: names and companies edited in the CRM update the matching
 * Comms contacts. Never creates Comms contacts (a CRM is not a phone book of
 * people who have texted you) and never touches identities or notes.
 */
export async function pullFromCrm(
  l: LoadedPlugin,
  maxPages = 5,
): Promise<{ updated: number; seen: number }> {
  const crm = l.plugin.crm;
  if (!crm?.pullContacts && !crm?.getContacts) return { updated: 0, seen: 0 };
  const db = getDb();
  let cursor = l.installation.syncCursor;
  let updated = 0;
  let seen = 0;
  try {
    for (let page = 0; page < maxPages; page++) {
      if (!crm.pullContacts) {
        const res = await pullLinked(l, cursor);
        updated += res.updated;
        seen += res.seen;
        cursor = res.cursor;
        if (!res.hasMore) break;
        continue;
      }
      const res = await crm.pullContacts(l.ctx, cursor);
      for (const c of res.contacts) {
        seen++;
        const ids = await matchContacts(c);
        updated += await applyCrmContact(l, c, ids, true);
        for (const id of ids) await saveLink(l.installation.id, id, c.externalId, c.url);
      }
      cursor = res.cursor;
      if (!res.hasMore) break;
    }
    await db
      .update(pluginInstallations)
      .set({ syncCursor: cursor, lastSyncAt: new Date(), lastError: null, lastErrorAt: null })
      .where(eq(pluginInstallations.id, l.installation.id));
    if (updated) await clearLookupCache();
    return { updated, seen };
  } catch (err) {
    await recordError(l.installation.id, err);
    log.warn({ plugin: l.installation.pluginId, err: (err as Error).message }, 'crm pull failed');
    throw err;
  }
}

export async function pullAllCrms(installationId?: string): Promise<void> {
  const list = installationId
    ? [await getLoaded(installationId)].filter((x): x is LoadedPlugin =>
        Boolean(x?.installation.enabled),
      )
    : await loadEnabled('crm');
  for (const l of list) await pullFromCrm(l).catch(() => {});
}

/** "Sync now" for one contact from the sidebar: link (and create) them in every enabled CRM. */
export async function pushContactToCrms(
  contactId: string,
): Promise<{ pluginId: string; ok: boolean; url?: string; error?: string }[]> {
  const subject = await subjectForContact(contactId);
  if (!subject) return [];
  const crms = await loadEnabled('crm');
  return Promise.all(
    crms.map(async (l) => {
      try {
        const r = await l.plugin.crm!.upsertContact(l.ctx, subject);
        await saveLink(l.installation.id, contactId, r.externalId, r.url);
        return { pluginId: l.installation.pluginId, ok: true, url: r.url };
      } catch (err) {
        await recordError(l.installation.id, err);
        return { pluginId: l.installation.pluginId, ok: false, error: (err as Error).message };
      }
    }),
  );
}
