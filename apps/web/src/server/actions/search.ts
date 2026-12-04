'use server';

import { findSearchMatches } from '@/server/search';
import { requireUser } from '@/lib/session';

export interface SearchHit {
  id: string;
  number: number;
  title: string;
  preview: string;
  lastMessageAt: string | null;
}

/**
 * Search across message bodies, contact names, and conversation titles.
 *
 * Message bodies use Postgres full-text search (websearch syntax: quoted
 * phrases, OR, -exclusions) against the GIN index on
 * to_tsvector('english', body). Names/titles use pg_trgm similarity so
 * substring and slightly-misspelled matches still hit their GIN trigram
 * indexes. Both are index-backed — the previous implementation was three
 * ILIKE '%term%' sequential scans.
 */
export async function searchConversations(term: string): Promise<SearchHit[]> {
  await requireUser();
  const q = term.trim();
  if (q.length < 2) return [];
  const rows = await findSearchMatches(q, 20);
  return rows.map((c) => ({
    id: c.id,
    number: c.number,
    title: c.contact?.displayName?.trim() || c.title?.trim() || 'Unknown contact',
    preview: c.lastMessagePreview ?? '',
    lastMessageAt: c.lastMessageAt ? c.lastMessageAt.toISOString() : null,
  }));
}
