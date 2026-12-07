#!/usr/bin/env bash
#
# Build Comms.app and a drag-to-Applications disk image. Run on a Mac with
# Xcode (or the Command Line Tools), Node 22 and pnpm.
#
#   apps/mac/scripts/build.sh
#     → apps/mac/build/Comms.app
#     → apps/mac/build/Comms-<version>-<arch>.dmg
#
# The app is self-contained: it bundles Node.js, PostgreSQL, Valkey (a
# Redis-compatible queue) and the built Comms server, so the person installing
# it needs nothing else.
#
# Environment (all optional):
#   ARCH                 arm64 | x86_64 (default: this Mac)
#   VERSION              default: version in the root package.json
#   BUILD_NUMBER         default: 1
#   SKIP_SERVER=1        reuse build/server from the last run (faster iteration)
#   CODESIGN_IDENTITY    "Developer ID Application: …"; default signs ad hoc
#   NOTARY_APPLE_ID, NOTARY_TEAM_ID, NOTARY_PASSWORD
#                        notarize and staple the disk image (needs CODESIGN_IDENTITY)

set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MAC_DIR="$(cd "$HERE/.." && pwd)"
REPO="$(cd "$MAC_DIR/../.." && pwd)"
OUT="$MAC_DIR/build"
CACHE="$OUT/cache"

ARCH="${ARCH:-$(uname -m)}"
VERSION="${VERSION:-$(node -p "require('$REPO/package.json').version")}"
BUILD_NUMBER="${BUILD_NUMBER:-1}"
NODE_MAJOR="${NODE_MAJOR:-22}"
# Relocatable PostgreSQL builds, published per platform by the embedded-postgres project.
PG_PACKAGE_VERSION="${PG_PACKAGE_VERSION:-17.12.0-beta.19}"
VALKEY_VERSION="${VALKEY_VERSION:-8.1.1}"
export MACOSX_DEPLOYMENT_TARGET=13.0

case "$ARCH" in
  arm64) NODE_ARCH=arm64; PG_ARCH=arm64 ;;
  x86_64) NODE_ARCH=x64; PG_ARCH=x64 ;;
  *) echo "Unsupported ARCH: $ARCH" >&2; exit 1 ;;
esac

step() { printf '\n\033[1m==> %s\033[0m\n' "$*"; }

mkdir -p "$OUT" "$CACHE"
RUNTIME="$OUT/runtime-$ARCH"

# ─── Node.js ────────────────────────────────────────────────────────────────
fetch_node() {
  step "Node.js $NODE_MAJOR ($NODE_ARCH)"
  local base="https://nodejs.org/dist/latest-v$NODE_MAJOR.x"
  local sums file
  sums="$(curl -fsSL "$base/SHASUMS256.txt")"
  file="$(echo "$sums" | awk '{print $2}' | grep -E "^node-v[0-9.]+-darwin-$NODE_ARCH\.tar\.gz$" | head -1)"
  [ -n "$file" ] || { echo "No Node.js download for darwin-$NODE_ARCH" >&2; exit 1; }
  [ -f "$CACHE/$file" ] || curl -fsSL "$base/$file" -o "$CACHE/$file"
  (cd "$CACHE" && echo "$sums" | grep " $file\$" | shasum -a 256 -c -)
  rm -rf "$RUNTIME/node" && mkdir -p "$RUNTIME/node/bin"
  tar -xzf "$CACHE/$file" -C "$CACHE"
  local dir="$CACHE/${file%.tar.gz}"
  cp "$dir/bin/node" "$RUNTIME/node/bin/node"
  cp "$dir/LICENSE" "$RUNTIME/node/LICENSE"
}

# ─── PostgreSQL ─────────────────────────────────────────────────────────────
fetch_postgres() {
  step "PostgreSQL ($PG_PACKAGE_VERSION, $PG_ARCH)"
  local work="$CACHE/pg-$PG_ARCH"
  rm -rf "$work" && mkdir -p "$work"
  (cd "$work" && npm pack --silent "@embedded-postgres/darwin-$PG_ARCH@$PG_PACKAGE_VERSION" >/dev/null && tar -xzf ./*.tgz)
  # npm can't ship symlinks; the package records them and recreates them.
  node "$work/package/scripts/hydrate-symlinks.js"
  rm -rf "$RUNTIME/postgres" && mkdir -p "$RUNTIME"
  cp -R "$work/package/native" "$RUNTIME/postgres"
  rm -f "$RUNTIME/postgres/pg-symlinks.json"
  test -x "$RUNTIME/postgres/bin/postgres"
  test -x "$RUNTIME/postgres/bin/initdb"
  test -f "$RUNTIME/postgres/share/postgresql/extension/pg_trgm.control"
}

# ─── Valkey (Redis-compatible, BSD licensed) ────────────────────────────────
build_valkey() {
  step "Valkey $VALKEY_VERSION"
  local tarball="$CACHE/valkey-$VALKEY_VERSION.tar.gz"
  [ -f "$tarball" ] || curl -fsSL "https://github.com/valkey-io/valkey/archive/refs/tags/$VALKEY_VERSION.tar.gz" -o "$tarball"
  local src="$CACHE/valkey-$VALKEY_VERSION-$ARCH"
  rm -rf "$src" && mkdir -p "$src"
  tar -xzf "$tarball" -C "$src" --strip-components 1
  make -C "$src" -j"$(sysctl -n hw.ncpu)" BUILD_TLS=no USE_SYSTEMD=no \
    CC="clang -arch $ARCH" >"$CACHE/valkey-build.log" 2>&1 \
    || { tail -50 "$CACHE/valkey-build.log"; exit 1; }
  rm -rf "$RUNTIME/valkey" && mkdir -p "$RUNTIME/valkey"
  cp "$src/src/valkey-server" "$RUNTIME/valkey/valkey-server"
  cp "$src/COPYING" "$RUNTIME/valkey/LICENSE"
}

# ─── Comms server ───────────────────────────────────────────────────────────
bundle_server() {
  step "Comms server"
  # Build in a clean copy so pruning dev dependencies never touches the
  # developer's own checkout.
  local stage="$OUT/stage"
  rm -rf "$stage" && mkdir -p "$stage"
  rsync -a "$REPO/" "$stage/" \
    --exclude .git --exclude node_modules --exclude .next --exclude dist \
    --exclude '*.tsbuildinfo' --exclude apps/mac/build --exclude apps/mac/.build \
    --exclude apps/desktop
  (
    cd "$stage"
    pnpm install --frozen-lockfile
    pnpm build
    # Drop build-only dependencies (TypeScript, test runners, …), and fetch
    # native modules (@node-rs/bcrypt, sharp) for the target Mac rather than
    # the build machine, so ARCH=x86_64 on Apple Silicon bundles Intel ones.
    pnpm install --prod --frozen-lockfile --config.confirmModulesPurge=false \
      --os=darwin --cpu="$NODE_ARCH"
  )
  rm -rf "$OUT/server"
  rsync -a "$stage/" "$OUT/server/" \
    --exclude apps/www --exclude apps/mac --exclude apps/desktop --exclude deploy --exclude .github \
    --exclude 'apps/web/.next/cache' --exclude '/apps/*/test' --exclude '/packages/*/test' \
    --exclude '*.tsbuildinfo'
  rm -rf "$stage"
  test -f "$OUT/server/packages/db/dist/migrate.js"
  test -f "$OUT/server/apps/worker/dist/index.js"
  test -d "$OUT/server/apps/web/.next"
}

# Native password hashing (@node-rs/bcrypt) must be in the bundle for this
# Mac's CPU. Comms would still run without it, on the bcryptjs fallback, but
# sign-ins would freeze the server for up to a second, so a missing binary
# fails the build instead of shipping quietly.
check_password_hashing() {
  step "Native password hashing ($NODE_ARCH)"
  local binary
  binary="$(find "$OUT/server/node_modules/.pnpm" -path "*/@node-rs/bcrypt-darwin-$NODE_ARCH/*.node" | head -1)"
  [ -n "$binary" ] || { echo "No @node-rs/bcrypt-darwin-$NODE_ARCH binary in the bundle" >&2; exit 1; }
  file -b "$binary" | grep -q "$ARCH" || { echo "$binary is not built for $ARCH" >&2; exit 1; }
  # Load it with the bundled Node, from the web app's folder exactly as the
  # server does, and check both directions with the bcryptjs fallback. A
  # machine that can't run this CPU's Node (arm64 on Intel) skips this part.
  if "$RUNTIME/node/bin/node" -e '' 2>/dev/null; then
    (cd "$OUT/server/apps/web" && "$RUNTIME/node/bin/node" -e "
      const native = require('@node-rs/bcrypt'), js = require('bcryptjs');
      const a = native.hashSync('probe', { cost: 4 }), b = js.hashSync('probe', 4);
      if (!native.verifySync('probe', a) || !js.compareSync('probe', a) || !native.verifySync('probe', b)) {
        console.error('bcrypt self-check failed'); process.exit(1);
      }
      console.log('native bcrypt loads, and its hashes match bcryptjs');
    ")
  else
    echo "Can't run $ARCH Node here; checked the binary's CPU only."
  fi
}

# ─── The app ────────────────────────────────────────────────────────────────
build_app() {
  step "Comms.app ($ARCH)"
  swift build -c release --arch "$ARCH" --package-path "$MAC_DIR"
  local bin
  bin="$(swift build -c release --arch "$ARCH" --package-path "$MAC_DIR" --show-bin-path)/CommsMac"

  local app="$OUT/Comms.app"
  rm -rf "$app"
  mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
  cp "$bin" "$app/Contents/MacOS/Comms"
  sed -e "s/__VERSION__/$VERSION/" -e "s/__BUILD__/$BUILD_NUMBER/" \
    "$MAC_DIR/Resources/Info.plist" >"$app/Contents/Info.plist"
  make_icon "$app/Contents/Resources/AppIcon.icns"
  cp -R "$RUNTIME" "$app/Contents/Resources/runtime"
  cp -R "$OUT/server" "$app/Contents/Resources/server"
}

make_icon() {
  local iconset="$CACHE/AppIcon.iconset" src="$MAC_DIR/Resources/AppIcon.png"
  rm -rf "$iconset" && mkdir -p "$iconset"
  for size in 16 32 128 256 512; do
    sips -z "$size" "$size" "$src" --out "$iconset/icon_${size}x${size}.png" >/dev/null
    sips -z "$((size * 2))" "$((size * 2))" "$src" --out "$iconset/icon_${size}x${size}@2x.png" >/dev/null
  done
  iconutil -c icns "$iconset" -o "$1"
}

# ─── Signing ────────────────────────────────────────────────────────────────
sign_app() {
  local app="$OUT/Comms.app"
  if [ -z "${CODESIGN_IDENTITY:-}" ]; then
    step "Signing ad hoc (set CODESIGN_IDENTITY for a Developer ID build)"
    codesign --force --deep --sign - "$app"
    return
  fi
  step "Signing with $CODESIGN_IDENTITY"
  local sign=(codesign --force --timestamp --options runtime --sign "$CODESIGN_IDENTITY")
  # Every Mach-O file inside must be signed, innermost first.
  while IFS= read -r -d '' file; do
    if file -b "$file" | grep -q 'Mach-O'; then
      if [ -x "$file" ] && file -b "$file" | grep -q 'executable'; then
        "${sign[@]}" --entitlements "$MAC_DIR/Resources/Runtime.entitlements" "$file"
      else
        "${sign[@]}" "$file"
      fi
    fi
  done < <(find "$app/Contents/Resources" -type f \( -perm -u+x -o -name '*.dylib' -o -name '*.node' -o -name '*.so' \) -print0)
  "${sign[@]}" --entitlements "$MAC_DIR/Resources/Comms.entitlements" "$app"
  codesign --verify --strict --deep "$app"
}

# ─── Disk image ─────────────────────────────────────────────────────────────
make_dmg() {
  local dmg="$OUT/Comms-$VERSION-$ARCH.dmg"
  step "Disk image → $(basename "$dmg")"
  local staging="$CACHE/dmg"
  rm -rf "$staging" "$dmg" && mkdir -p "$staging"
  ditto "$OUT/Comms.app" "$staging/Comms.app"
  ln -s /Applications "$staging/Applications"
  # hdiutil intermittently fails with "Resource busy" while Spotlight or
  # XProtect is still scanning the staged files; waiting and retrying works.
  local attempt
  for attempt in 1 2 3 4 5; do
    if hdiutil create -volname "Comms" -srcfolder "$staging" -ov -format ULFO "$dmg" >/dev/null; then
      break
    fi
    [ "$attempt" = 5 ] && { echo "hdiutil create failed 5 times" >&2; exit 1; }
    echo "hdiutil create failed (attempt $attempt); retrying…"
    sleep $((attempt * 10))
  done
  rm -rf "$staging"
  if [ -n "${CODESIGN_IDENTITY:-}" ]; then
    codesign --force --timestamp --sign "$CODESIGN_IDENTITY" "$dmg"
  fi
  if [ -n "${NOTARY_APPLE_ID:-}" ] && [ -n "${CODESIGN_IDENTITY:-}" ]; then
    step "Notarizing"
    xcrun notarytool submit "$dmg" --apple-id "$NOTARY_APPLE_ID" --team-id "$NOTARY_TEAM_ID" \
      --password "$NOTARY_PASSWORD" --wait
    xcrun stapler staple "$dmg"
  fi
  echo "$dmg"
}

if [ "${SKIP_RUNTIME:-0}" != 1 ] || [ ! -d "$RUNTIME" ]; then
  fetch_node
  fetch_postgres
  build_valkey
fi
if [ "${SKIP_SERVER:-0}" != 1 ] || [ ! -d "$OUT/server" ]; then
  bundle_server
fi
check_password_hashing
build_app
sign_app
make_dmg
du -sh "$OUT/Comms.app" "$OUT"/Comms-*.dmg
