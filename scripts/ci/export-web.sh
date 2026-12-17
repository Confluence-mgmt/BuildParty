#!/usr/bin/env bash
# Export the game with its "Web" preset (single-threaded) to build/ci/<game>/web/.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
bp_game "$@"
if [ -z "${GODOT:-}" ]; then GODOT=$("$HERE/install-godot.sh" --templates); else "$HERE/install-godot.sh" --templates > /dev/null; fi
export GODOT
bp_ensure_imported
web=$OUT/web
rm -rf "$web"
mkdir -p "$web"
log=$OUT/export.log
set +e
"$GODOT" --headless --path "$GAME" --export-release "Web" "$web/index.html" 2>&1 | tee "$log"
code=${PIPESTATUS[0]}
set -e
if [ "$code" -ne 0 ]; then echo "FAIL: export exited $code" >&2; exit 1; fi
for f in index.html index.js index.wasm index.pck; do
  if [ ! -s "$web/$f" ]; then echo "FAIL: export produced no $f" >&2; exit 1; fi
done
bp_fail_on_errors "$log"
echo "PASS: web export $NAME -> $web"
