#!/usr/bin/env bash
# Run every Godot CI check on one game, the same way CI does:
#   scripts/ci/check.sh games/smoke
# Steps: import, GUT tests, Web export, screenshot, and for a multiplayer kit
# (games/_kits/<kit>, T-19) the 1-server 2-client convergence check
# (kit_check.py). Runs them all, then exits 1 if any failed.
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
if [ -f "$GAME/kit/ci.json" ]; then
  echo "::group::kit_check.py $NAME"
  if python3 "$HERE/kit_check.py" "$GAME"; then summary+=("PASS kit_check.py"); else summary+=("FAIL kit_check.py"); status=1; fi
  echo "::endgroup::"
  # On CI, print the two clients' screenshots as base64 (no artifact access needed).
  if [ "${CI:-}" = "true" ]; then
    for shot in "$OUT/kit/client1/screenshot.png" "$OUT/kit/client2/screenshot.png"; do
      [ -f "$shot" ] || continue
      echo "::group::${shot#"$OUT/"} base64"
      base64 -w0 "$shot"
      echo
      echo "::endgroup::"
    done
  fi
fi
printf '%s\n' "${summary[@]}"
echo "Outputs in $OUT"
exit "$status"
