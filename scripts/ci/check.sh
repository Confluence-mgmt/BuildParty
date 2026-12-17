#!/usr/bin/env bash
# Run every Godot CI check on one game, the same way CI does:
#   scripts/ci/check.sh games/smoke
# Steps: import, GUT tests, Web export, screenshot. Runs them all, then exits 1 if any failed.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
bp_game "$@"
bp_godot
status=0
summary=()
for step in import.sh test.sh export-web.sh screenshot.sh; do
  echo "::group::$step $NAME"
  if "$HERE/$step" "$GAME"; then summary+=("PASS $step"); else summary+=("FAIL $step"); status=1; fi
  echo "::endgroup::"
done
printf '%s\n' "${summary[@]}"
echo "Outputs in $OUT"
exit "$status"
