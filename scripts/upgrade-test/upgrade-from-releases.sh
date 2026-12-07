#!/usr/bin/env bash
# Upgrade databases from older versions to this checkout: from every point in
# the migration history, then from every published release (v* tags),
# the way a real install that skipped versions would.
#
# For each release:
#   1. build that release's migrator in a git worktree and install its schema
#   2. put data in every table (db-tools.mjs seed)
#   3. run this checkout's migrator over it
#   4. check no rows were lost, and that the schema now matches a fresh install
#
#   DATABASE_URL=postgres://… scripts/upgrade-test/upgrade-from-releases.sh
#
# Needs: a Postgres the script may wipe, pnpm, `pnpm build` (or at least
# `pnpm --filter @comms/db build`) already run here, and tags fetched
# (`git fetch --tags`). Set RELEASES="v0.1.0 v0.2.0" to test only some.
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL is required}"
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
tools="$here/db-tools.mjs"
work="$(mktemp -d)"
trap 'cd "$repo"; git worktree prune; rm -rf "$work"' EXIT

wipe() {
  node -e '
    const { createRequire } = require("node:module");
    const pg = createRequire(process.argv[1])("pg");
    const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
    c.connect()
      .then(() => c.query("drop schema if exists public cascade; drop schema if exists drizzle cascade; create schema public;"))
      .then(() => c.end())
      .catch((e) => { console.error(e); process.exit(1); });
  ' "$repo/packages/db/package.json"
}

failed=0
check_rows() {
  node -e '
    const [before, after] = process.argv.slice(1).map((f) => JSON.parse(require("fs").readFileSync(f, "utf8")));
    const lost = Object.entries(before).filter(([t, n]) => t in after && after[t] < n);
    if (lost.length) { console.error("rows lost:", lost.map(([t, n]) => `${t} ${n}→${after[t]}`).join(", ")); process.exit(1); }
  ' "$1" "$2"
}

echo "── fresh install of this checkout (the reference schema)"
wipe
node "$repo/packages/db/dist/migrate.js"
node "$tools" schema > "$work/fresh-schema.json"

# Every point in the migration history, not only tagged releases: a database
# stopped after migration k, filled with data, then brought up to date. This
# covers installs built from main between releases, and keeps working before
# there are many tags. MIGRATION_STEP=5 tests every fifth point instead.
total=$(node -p "require('$repo/packages/db/migrations/meta/_journal.json').entries.length")
step="${MIGRATION_STEP:-1}"
echo
echo "── upgrading from every point in the migration history (step $step of $total)"
for ((k = 1; k < total; k += step)); do
  wipe
  partial="$work/partial-$k"
  cp -r "$repo/packages/db/migrations" "$partial"
  node -e '
    const fs = require("fs"); const [p, k] = process.argv.slice(1);
    const j = JSON.parse(fs.readFileSync(p, "utf8")); j.entries = j.entries.slice(0, Number(k));
    fs.writeFileSync(p, JSON.stringify(j));
  ' "$partial/meta/_journal.json" "$k"
  node --input-type=module -e '
    const { upgradeDatabase } = await import(process.argv[1]);
    await upgradeDatabase({ connectionString: process.env.DATABASE_URL, migrationsFolder: process.argv[2], log: () => {} });
  ' "$repo/packages/db/dist/upgrade.js" "$partial"
  node "$tools" seed > "$work/partial-$k-before.json"
  if ! node "$repo/packages/db/dist/migrate.js" > "$work/partial-$k.log" 2>&1; then
    echo "✗ after migration $k: the upgrade failed"
    cat "$work/partial-$k.log"
    failed=1
    continue
  fi
  node "$tools" counts > "$work/partial-$k-after.json"
  if ! check_rows "$work/partial-$k-before.json" "$work/partial-$k-after.json"; then
    echo "✗ after migration $k: data was lost"
    failed=1
  fi
done
[ $failed = 0 ] && echo "✓ every point in the history upgrades with its data intact"

releases="${RELEASES:-$(git -C "$repo" tag -l 'v*' --sort=version:refname)}"
if [ -z "$releases" ]; then
  echo "no releases to upgrade from"
  exit $failed
fi

for tag in $releases; do
  echo
  echo "── upgrading from $tag"
  old="$work/$tag"
  git -C "$repo" worktree add --detach --quiet "$old" "$tag"
  (cd "$old" && pnpm install --frozen-lockfile --filter @comms/db --silent && pnpm --filter @comms/db build >/dev/null)

  wipe
  node "$old/packages/db/dist/migrate.js"
  node "$tools" seed > "$work/$tag-before.json"
  echo "   seeded $(grep -c ':' "$work/$tag-before.json") tables on $tag's schema"

  if ! node "$repo/packages/db/dist/migrate.js"; then
    echo "✗ $tag: the upgrade failed"
    failed=1
    continue
  fi

  node "$tools" counts > "$work/$tag-after.json"
  node "$tools" schema > "$work/$tag-schema.json"

  if ! check_rows "$work/$tag-before.json" "$work/$tag-after.json"; then
    echo "✗ $tag: data was lost"
    failed=1
  fi

  if ! diff -u "$work/fresh-schema.json" "$work/$tag-schema.json" > "$work/$tag-schema.diff"; then
    echo "✗ $tag: upgraded schema differs from a fresh install:"
    head -80 "$work/$tag-schema.diff"
    failed=1
  else
    echo "✓ $tag → this checkout: upgraded, no rows lost, schema matches a fresh install"
  fi
done

exit $failed
