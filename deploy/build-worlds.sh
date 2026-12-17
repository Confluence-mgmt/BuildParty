#!/usr/bin/env bash
# Build the game worlds the app image serves (T-22): for every multiplayer game
# (a games/<slug>/ with the Net addon, addons/bp_net/net.gd), or the games
# named, write
#   <out>/<slug>/project/  the game, imported, ready for `godot --headless --path ... -- --server`
#   <out>/<slug>/web/      its Web export, for the "Join world" button (with --web)
# Tests and GUT are left out of the copy (the game server never needs them);
# the ci/ driver stays, so deploy/worlds-check.sh can script a client.
#
# Usage: deploy/build-worlds.sh <out> [--web] [games/<slug> ...]
# Needs Godot ($GODOT, or scripts/ci/install-godot.sh; --web also needs the
# export templates).
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd)
# shellcheck source=../scripts/ci/lib.sh
source "$ROOT/scripts/ci/lib.sh"

OUT=${1:?usage: deploy/build-worlds.sh <out> [--web] [games/<slug> ...]}
shift
WEB=0
if [ "${1:-}" = "--web" ]; then WEB=1; shift; fi
if [ $# -eq 0 ]; then
  set --
  for net in "$ROOT"/games/*/addons/bp_net/net.gd; do
    [ -f "$net" ] && set -- "$@" "$(dirname "$(dirname "$(dirname "$net")")")"
  done
fi
if [ $# -eq 0 ]; then echo "build-worlds: no multiplayer games found" >&2; exit 0; fi

if [ -z "${GODOT:-}" ]; then
  if [ "$WEB" = 1 ]; then GODOT=$("$ROOT/scripts/ci/install-godot.sh" --templates); else GODOT=$("$ROOT/scripts/ci/install-godot.sh"); fi
fi
mkdir -p "$OUT"
OUT=$(cd "$OUT" && pwd)

for game in "$@"; do
  game=$(cd "$game" && pwd)
  slug=$(basename "$game")
  [[ "$slug" =~ ^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$ ]] || { echo "build-worlds: bad game folder name $slug" >&2; exit 1; }
  echo "== world $slug"
  dest=$OUT/$slug
  rm -rf "$dest"
  mkdir -p "$dest/project"
  tar -C "$game" --exclude=./.godot --exclude=./tests --exclude=./addons/gut --exclude=./addons/buildparty_ci --exclude=./build -cf - . | tar -C "$dest/project" -xf -
  set +e
  "$GODOT" --headless --path "$dest/project" --import > "$dest/import.log" 2>&1
  code=$?
  set -e
  if [ "$code" -ne 0 ]; then cat "$dest/import.log"; echo "FAIL: import of $slug exited $code" >&2; exit 1; fi
  bp_fail_on_errors "$dest/import.log" || { cat "$dest/import.log"; exit 1; }
  if [ "$WEB" = 1 ]; then
    mkdir -p "$dest/web"
    set +e
    "$GODOT" --headless --path "$dest/project" --export-release "Web" "$dest/web/index.html" > "$dest/export.log" 2>&1
    code=$?
    set -e
    if [ "$code" -ne 0 ] || [ ! -s "$dest/web/index.wasm" ]; then cat "$dest/export.log"; echo "FAIL: Web export of $slug" >&2; exit 1; fi
    bp_fail_on_errors "$dest/export.log" || { cat "$dest/export.log"; exit 1; }
  fi
  echo "PASS: world $slug -> $dest"
done
