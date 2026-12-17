#!/usr/bin/env bash
# Install the pinned GUT test addon (scripts/ci/gut-version) into <game>/addons/gut.
# GUT is fetched, not committed, so games/ stays small; .gitignore covers it.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
bp_game "$@"
VERSION=$(tr -d '[:space:]' < "$HERE/gut-version")
STAMP=$GAME/addons/gut/.bp-version
if [ -f "$STAMP" ] && [ "$(cat "$STAMP")" = "$VERSION" ]; then
  exit 0
fi
echo "Installing GUT $VERSION into $GAME/addons/gut" >&2
tmp=$(mktemp -d)
curl -fsSL --retry 4 --retry-delay 3 -o "$tmp/gut.zip" \
  "https://github.com/bitwes/Gut/archive/refs/tags/v${VERSION}.zip"
bp_verify_sha256 "$tmp/gut.zip" "Gut-${VERSION}.zip"
unzip -q "$tmp/gut.zip" -d "$tmp"
src=$(find "$tmp" -mindepth 3 -maxdepth 3 -type d -path '*/addons/gut' | head -n 1)
if [ -z "$src" ]; then
  echo "FAIL: addons/gut not found in the GUT $VERSION archive" >&2
  exit 1
fi
rm -rf "$GAME/addons/gut"
mkdir -p "$GAME/addons"
cp -R "$src" "$GAME/addons/gut"
echo "$VERSION" > "$STAMP"
rm -rf "$tmp"
