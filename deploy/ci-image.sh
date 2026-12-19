#!/usr/bin/env bash
# CI `image` job body (T-17), also runnable locally: start the already built
# image (buildparty:local) with docker compose, smoke it, check it runs as a
# non-root user with a working Godot, run `ops preflight` (T-44), restart it
# and check the data survived.
set -euo pipefail
cd "$(dirname "$0")/.."
export BP_PORT=${BP_PORT:-2567}
BASE=http://localhost:$BP_PORT
dc() { docker compose -p bp-ci "$@"; }
party=$(mktemp)
cleanup() {
  status=$?
  if [ "$status" != 0 ]; then dc ps -a || true; dc logs --no-color || true; fi
  dc down -v --remove-orphans >/dev/null 2>&1 || true
  rm -f "$party"
  exit "$status"
}
trap cleanup EXIT

echo "== start (waits for the image healthcheck)"
dc up -d --no-build --wait --wait-timeout 120

echo "== smoke"
BP_PARTY_FILE=$party deploy/smoke.sh "$BASE"

echo "== ops preflight inside the stack (T-44): passes, skipping only the items that need Mike's keys"
dc exec -T -u node app /app/deploy/ops preflight

echo "== runs as non-root"
# Only the init process (docker-init, from compose `init: true`) and the T-26c
# sandbox supervisor (and the unshare it waits on for each party game run) may be root.
dc top app
root_procs=$(dc top app | awk 'NR==1 { for (i = 1; i <= NF; i++) if ($i == "UID") c = i; next }
  c && ($c == "root" || $c == "0")' | grep -v -e docker-init -e 'sandbox/src/supervisor.ts' -e 'unshare --mount --pid' || true)
[ "$(dc top app | grep -c 'sandbox/src/supervisor.ts')" -ge 1 ] || { echo "FAIL: the sandbox supervisor is not running" >&2; dc logs --no-color app | grep -i sandbox >&2 || true; exit 1; }
[ -n "$(dc top app | head -1 | grep -w UID)" ] || { echo "FAIL: no UID column in compose top" >&2; exit 1; }
if [ -n "$root_procs" ]; then echo "FAIL: processes running as root:" >&2; echo "$root_procs" >&2; exit 1; fi
dc top app | awk 'NR>1' | grep -q node || { echo "FAIL: no node process found" >&2; exit 1; }

echo "== Godot headless and Web templates inside the image"
dc exec -T -u node app sh -c '"$GODOT" --headless --version && ls "$HOME"/.local/share/godot/export_templates/*/web_nothreads_release.zip'

echo "== Roblox toolchain inside the image (T-35): builds the smoke place offline"
dc exec -T -u node app sh -c 'BP_CI_OUT=/tmp/roblox-smoke /app/tools/roblox/check.sh /app/games/_roblox/smoke build && test -s /tmp/roblox-smoke/smoke.rbxl'

echo "== game worlds: 2 parties, 2 separate worlds (T-22)"
deploy/worlds-check.sh

echo "== party game code is isolated from the app (T-26c)"
deploy/isolation-check.sh

echo "== restart keeps the data volume"
dc restart app
dc up -d --no-build --wait --wait-timeout 120
if [ -s "$party" ]; then
  BP_CHECK_PARTY_FILE=$party deploy/smoke.sh "$BASE"
else
  deploy/smoke.sh "$BASE"
fi
echo "image: passed"
