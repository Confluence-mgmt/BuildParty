#!/usr/bin/env bash
# Install the pinned Godot editor (version in scripts/ci/godot-version) and print its path.
# --templates also installs the Web export templates; --desktop-templates (T-45)
# the Windows x86_64, Linux x86_64 and macOS release templates as well (from the
# same pinned .tpz). Reuses the cache when present.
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

WEB_TPL="templates/web_nothreads_release.zip templates/web_nothreads_debug.zip"
DESKTOP_TPL="templates/windows_release_x86_64.exe templates/linux_release.x86_64 templates/macos.zip"
want=
case "${1:-}" in
  --templates) [ -f "$TPL_DIR/web_nothreads_release.zip" ] || want=$WEB_TPL ;;
  --desktop-templates)
    for f in $WEB_TPL $DESKTOP_TPL; do [ -f "$TPL_DIR/${f#templates/}" ] || { want="$WEB_TPL $DESKTOP_TPL"; break; }; done ;;
esac
if [ -n "$want" ]; then
  echo "Installing Godot $VERSION export templates ($1) into $TPL_DIR" >&2
  mkdir -p "$TPL_DIR"
  tmp=$(mktemp -d)
  fetch "$BASE/Godot_v${VERSION}-stable_export_templates.tpz" "$tmp/templates.tpz"
  bp_verify_sha256 "$tmp/templates.tpz" "Godot_v${VERSION}-stable_export_templates.tpz"
  # shellcheck disable=SC2086 # word splitting is the list of files
  unzip -q -j -o "$tmp/templates.tpz" templates/version.txt $want -d "$TPL_DIR"
  rm -rf "$tmp"
fi

echo "$BIN"
