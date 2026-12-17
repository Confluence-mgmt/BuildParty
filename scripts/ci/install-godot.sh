#!/usr/bin/env bash
# Install the pinned Godot editor (version in scripts/ci/godot-version) and print its path.
# --templates also installs the Web export templates. Reuses the cache when present.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
VERSION=$(tr -d '[:space:]' < "$HERE/godot-version")
CACHE=${BP_GODOT_CACHE:-$HOME/.cache/buildparty/godot}/$VERSION
BIN=$CACHE/Godot_v${VERSION}-stable_linux.x86_64
BASE=https://github.com/godotengine/godot/releases/download/${VERSION}-stable
TPL_DIR=${XDG_DATA_HOME:-$HOME/.local/share}/godot/export_templates/${VERSION}.stable

fetch() { curl -fsSL --retry 4 --retry-delay 3 -o "$2" "$1"; }

if [ ! -x "$BIN" ]; then
  echo "Installing Godot $VERSION into $CACHE" >&2
  mkdir -p "$CACHE"
  tmp=$(mktemp -d)
  fetch "$BASE/Godot_v${VERSION}-stable_linux.x86_64.zip" "$tmp/godot.zip"
  bp_verify_sha256 "$tmp/godot.zip" "Godot_v${VERSION}-stable_linux.x86_64.zip"
  unzip -q -o "$tmp/godot.zip" -d "$CACHE"
  chmod +x "$BIN"
  rm -rf "$tmp"
fi

if [ "${1:-}" = "--templates" ] && [ ! -f "$TPL_DIR/web_nothreads_release.zip" ]; then
  echo "Installing Godot $VERSION Web export templates into $TPL_DIR" >&2
  mkdir -p "$TPL_DIR"
  tmp=$(mktemp -d)
  fetch "$BASE/Godot_v${VERSION}-stable_export_templates.tpz" "$tmp/templates.tpz"
  bp_verify_sha256 "$tmp/templates.tpz" "Godot_v${VERSION}-stable_export_templates.tpz"
  unzip -q -j -o "$tmp/templates.tpz" templates/version.txt \
    templates/web_nothreads_release.zip templates/web_nothreads_debug.zip -d "$TPL_DIR"
  rm -rf "$tmp"
fi

echo "$BIN"
