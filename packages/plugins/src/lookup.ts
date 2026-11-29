import { getRedis, logger } from '@comms/core';
import { lookupSummary, type Card, type Subject } from '@comms/plugin-sdk';
import { LOOKUP_CACHE_PREFIX, loadEnabled, recordError, type LoadedPlugin } from './store.js';
import { subjectForContact } from './subject.js';

const log = logger.child({ module: 'plugins.lookup' });

export interface AppLookup {
  installationId: string;
  pluginId: string;
  name: string;
  domain: string | null;
  iconUrl: string | null;
  ok: boolean;
  cards: Card[];
  /** Plain text for the AI; empty when nothing was found. */
  summary: string;
  error?: string;
}

const CACHE_SECONDS = 120;
const TIMEOUT_MS = 8000;

function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  let t: ReturnType<typeof setTimeout>;
  return Promise.race([
    p,
    new Promise<T>((_, reject) => {
      t = setTimeout(() => reject(new Error(`${label} took longer than ${ms / 1000}s`)), ms);
    }),
  ]).finally(() => clearTimeout(t));
}

async function runOne(l: LoadedPlugin, subject: Subject): Promise<AppLookup> {
  const m = l.plugin.manifest;
  const base = {
    installationId: l.installation.id,
    pluginId: m.id,
    name: m.name,
    domain: m.domain ?? null,
    iconUrl: m.iconUrl ?? null,
  };
  try {
    const result = await withTimeout(l.plugin.lookup!(l.ctx, subject), TIMEOUT_MS, m.name);
    const cards = Array.isArray(result?.cards) ? result.cards.slice(0, 6) : [];
    return {
      ...base,
      ok: true,
      cards,
      summary: cards.length ? lookupSummary({ ...result, cards }) : '',
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.warn({ plugin: m.id, err: message }, 'lookup failed');
    await recordError(l.installation.id, err);
    return { ...base, ok: false, cards: [], summary: '', error: message };
  }
}

/**
 * Ask every enabled lookup app about a person, in parallel. A slow or broken
 * app never holds up the others: each has its own timeout and failure.
 * Returns [] when no lookup app is installed (the default).
 */
export async function runLookups(
  subject: Subject,
  opts: { fresh?: boolean } = {},
): Promise<AppLookup[]> {
  if (!subject.emails.length && !subject.phones.length) return [];
  const cacheKey = subject.contactId ? `${LOOKUP_CACHE_PREFIX}${subject.contactId}` : null;
  if (cacheKey && !opts.fresh) {
    const hit = await getRedis()
      .get(cacheKey)
      .catch(() => null);
    if (hit) return JSON.parse(hit) as AppLookup[];
  }
  const apps = await loadEnabled('lookup');
  if (!apps.length) return [];
  const results = await Promise.all(apps.map((a) => runOne(a, subject)));
  if (cacheKey) {
    await getRedis()
      .set(cacheKey, JSON.stringify(results), 'EX', CACHE_SECONDS)
      .catch(() => {});
  }
  return results;
}

export async function lookupContact(
  contactId: string,
  opts: { fresh?: boolean; conversationId?: string | null } = {},
): Promise<AppLookup[]> {
  const subject = await subjectForContact(contactId, opts.conversationId ?? null);
  return subject ? runLookups(subject, opts) : [];
}

/**
 * The integration point for AI drafting and autopilot: what the team's apps
 * know about this person, as a few lines of plain text. Empty string when no
 * app is installed or nothing matched — callers can append it unconditionally.
 *
 *     const extra = await appContextForContact(contactId);
 *     if (extra) systemPrompt += `\n\nFrom connected apps:\n${extra}`;
 */
export async function appContextForContact(contactId: string): Promise<string> {
  const results = await lookupContact(contactId).catch(() => [] as AppLookup[]);
  return results
    .filter((r) => r.ok && r.summary)
    .map((r) => `${r.name}: ${r.summary}`)
    .join('\n');
}
