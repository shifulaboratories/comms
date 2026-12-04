/**
 * The sidebar's folder links, in the order they are listed, for the `g 1` …
 * `g 9` shortcuts. A module-level registry, like `inbox-nav`: the sidebar and
 * the keyboard listener live in different parts of the tree.
 */
let hrefs: string[] = [];

export function setFolderHrefs(next: string[]) {
  hrefs = next;
}

/** The nth folder (1-based), or null when there are fewer folders than that. */
export function folderHref(n: number): string | null {
  return hrefs[n - 1] ?? null;
}
