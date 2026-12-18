#!/usr/bin/env bash
# Check, test and build one Roblox place (T-35): the same script for CI, a
# worker's local run and the engine adapter (server/engines/roblox).
#
#   tools/roblox/check.sh <game folder> [step ...]
#
# Steps, in order (default: all): lint (Selene), format (stylua --check),
# analyze (rojo sourcemap + luau-lsp analyze with the pinned Roblox
# definitions), test (Lune specs, tools/roblox/test.luau), build (rojo
# build -> <out>/<name>.rbxl). Every step runs even after a failure, so the
# log shows them all; each prints "roblox-<step>: ok" or "roblox-<step>: FAILED",
# then one summary line "roblox: <passed>/<total> steps ok". Exit 1 if any failed.
#
#   BP_ROBLOX_BIN  folder with the tools (default: tools/roblox/install.sh, which downloads)
#   BP_CI_OUT      output folder (default build/ci/<name>); the .rbxl and sourcemap go here
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
GAME=${1:?usage: tools/roblox/check.sh <game folder> [lint|format|analyze|test|build ...]}
shift
[ -d "$GAME" ] || { echo "check.sh: $GAME is not a folder" >&2; exit 2; }
GAME=$(cd "$GAME" && pwd)
NAME=$(basename "$GAME")
[ -f "$GAME/default.project.json" ] || { echo "check.sh: $GAME has no default.project.json (not a Rojo project)" >&2; exit 2; }
STEPS=("$@")
[ ${#STEPS[@]} -gt 0 ] || STEPS=(lint format analyze test build)
for s in "${STEPS[@]}"; do
  case "$s" in lint|format|analyze|test|build) ;; *) echo "check.sh: unknown step $s" >&2; exit 2 ;; esac
done

if [ -z "${BP_ROBLOX_BIN:-}" ]; then
  BP_ROBLOX_BIN=$("$HERE/install.sh") || { echo "check.sh: tool install failed" >&2; exit 1; }
fi
BIN=$BP_ROBLOX_BIN
REPO=$(cd "$HERE/../.." && pwd)
OUT=${BP_CI_OUT:-$REPO/build/ci/$NAME}
mkdir -p "$OUT"

pick() { # first existing file in the game, else the default
  for f in "$@"; do [ -f "$GAME/$f" ] && { echo "$GAME/$f"; return; }; done
  return 1
}
SELENE_CFG=$(pick selene.toml) || SELENE_CFG=$HERE/config/selene.toml
STYLUA_CFG=$(pick stylua.toml .stylua.toml) || STYLUA_CFG=$HERE/config/stylua.toml

# Luau sources: every .lua/.luau under the game, outside build output and hidden folders.
mapfile -t SOURCES < <(cd "$GAME" && find . \( -name build -o -name node_modules -o -name '.*' ! -name . \) -prune -o -type f \( -name '*.luau' -o -name '*.lua' \) -print | sed 's|^\./||' | sort)

cd "$GAME"
passed=0
failed=()
run_step() {
  local step=$1; shift
  echo "== roblox-$step"
  if "$@"; then
    echo "roblox-$step: ok"; passed=$((passed + 1))
  else
    echo "roblox-$step: FAILED"; failed+=("$step")
  fi
}

step_lint() { [ ${#SOURCES[@]} -eq 0 ] || "$BIN/selene" --config "$SELENE_CFG" --no-summary "${SOURCES[@]}"; }
step_format() { [ ${#SOURCES[@]} -eq 0 ] || "$BIN/stylua" --check --config-path "$STYLUA_CFG" "${SOURCES[@]}"; }
step_analyze() {
  "$BIN/rojo" sourcemap default.project.json --output "$OUT/sourcemap.json" || return 1
  [ ${#SOURCES[@]} -eq 0 ] && return 0
  local log rc
  log=$("$BIN/luau-lsp" analyze --platform roblox --sourcemap "$OUT/sourcemap.json" \
    --definitions "@roblox=$BIN/roblox.d.luau" --definitions "@testing=$HERE/config/testing.d.luau" \
    "${SOURCES[@]}" 2>&1); rc=$?
  # luau-lsp prints its own [INFO]/[WARN] start-up lines; keep the findings.
  printf '%s\n' "$log" | grep -v '^\[\(INFO\|WARN\)\]' || true
  return $rc
}
step_test() { "$BIN/lune" run "$HERE/test.luau" "$GAME"; }
step_build() {
  local tmp="$OUT/.tmp-$NAME.rbxl"
  rm -f "$tmp"
  "$BIN/rojo" build default.project.json --output "$tmp" && [ -s "$tmp" ] && mv -f "$tmp" "$OUT/$NAME.rbxl" && echo "built $OUT/$NAME.rbxl"
}

for s in "${STEPS[@]}"; do run_step "$s" "step_$s"; done

total=${#STEPS[@]}
if [ ${#failed[@]} -eq 0 ]; then
  echo "roblox: $passed/$total steps ok"
  exit 0
fi
echo "roblox: $passed/$total steps ok; failed: ${failed[*]}"
exit 1
