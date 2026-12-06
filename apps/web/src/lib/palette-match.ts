/**
 * Does a palette label match what was typed?
 *
 * Every typed word must start some word of the label, in any order, so "as
 * ja" finds "Assign to Jamie" and "pri urg" finds "Priority: Urgent" — the
 * fewest keystrokes that still say which command you mean. A plain substring
 * match is kept as well, for people who type the middle of a name.
 */
export function matchesLabel(label: string, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const l = label.toLowerCase();
  if (l.includes(q)) return true;
  const words = l.split(/[^a-z0-9@.]+/).filter(Boolean);
  return q
    .split(/\s+/)
    .filter(Boolean)
    .every((part) => words.some((w) => w.startsWith(part)));
}
