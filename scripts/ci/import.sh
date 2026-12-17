#!/usr/bin/env bash
# godot --headless --import; fails on a non-zero exit or any ERROR in the log.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
bp_game "$@"
bp_godot
if [ -d "$GAME/tests" ]; then "$HERE/install-gut.sh" "$GAME"; fi
log=$OUT/import.log
set +e
"$GODOT" --headless --path "$GAME" --import 2>&1 | tee "$log"
code=${PIPESTATUS[0]}
set -e
if [ "$code" -ne 0 ]; then echo "FAIL: import exited $code" >&2; exit 1; fi
bp_fail_on_errors "$log"
echo "PASS: import $NAME"
