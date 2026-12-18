#!/usr/bin/env bash
# Check, test and build one Roblox place (T-35): the same script for CI, a
# worker's local run and the engine adapter (server/engines/roblox).
#
#   tools/roblox/check.sh <game folder> [step ...]
#
# Steps, in order (default: all): lint (Selene), format (stylua --check),
# analyze (luau-lsp analyze with the pinned Roblox definitions and the Rojo
# sourcemap; every non-spec file must be --!strict and no .luaurc is
# allowed), test (Lune specs, tools/roblox/test.luau; passes only with the
# runner's lune-result.json saying done with 0 failed), build (rojo build
# -> <out>/<name>.rbxl, kept only when every script in it is exactly a
# checked .lua/.luau file). The project step always runs first: no symlinks in
# the game, and every $path and every file Rojo would build in stays inside
# the game folder; when it fails, no other step runs. The other steps all run
# even after a failure, so the log shows them all. Each step prints
# "roblox-<step>: ok" or "roblox-<step>: FAILED" and appends the same line
# to <out>/steps.txt (the record the engine adapter reads: printed output
# from specs cannot add to it), then one summary line
# "roblox: <passed>/<total> steps ok". Exit 1 if any failed.
#
#   BP_ROBLOX_BIN  folder with the tools (default: tools/roblox/install.sh, which downloads)
#   BP_CI_OUT      output folder (default build/ci/<name>); the .rbxl and sourcemap go here
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
GAME=${1:?usage: tools/roblox/check.sh <game folder> [lint|format|analyze|test|build ...]}
shift
[ -d "$GAME" ] || { echo "check.sh: $GAME is not a folder" >&2; exit 2; }
GAME=$(cd "$GAME" && pwd -P)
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
# Always BuildParty's lint config: a game's own selene.toml could switch lint
# off. A game's stylua.toml / .stylua.toml may set its own style.
SELENE_CFG=$HERE/config/selene.toml
STYLUA_CFG=$(pick stylua.toml .stylua.toml) || STYLUA_CFG=$HERE/config/stylua.toml

# Luau sources: every .lua/.luau file anywhere in the game, hidden and
# build folders included (Rojo builds those in too). Kept as ./paths so a
# file named like an option is never read as one.
mapfile -t SOURCES < <(cd "$GAME" && find . -type f \( -name '*.luau' -o -name '*.lua' \) -print | sort)
STEPS_FILE=$OUT/steps.txt
: > "$STEPS_FILE"

cd "$GAME"
passed=0
failed=()
run_step() {
  local step=$1; shift
  echo "== roblox-$step"
  if "$@"; then
    echo "roblox-$step: ok"; echo "roblox-$step: ok" >> "$STEPS_FILE"; passed=$((passed + 1))
  else
    echo "roblox-$step: FAILED"; echo "roblox-$step: FAILED" >> "$STEPS_FILE"; failed+=("$step")
  fi
}

# Rojo puts every $path and every file under it into the place, so a path
# (or symlink) that leaves the game would ship another folder's files.
step_project() {
  local links
  links=$(find . -type l -print)
  if [ -n "$links" ]; then echo "symlinks are not allowed in a Roblox game:"; echo "$links"; return 1; fi
  inside() { # every listed path resolves inside the game
    local p real ok=0
    while IFS= read -r p; do
      [ -n "$p" ] || continue
      real=$(realpath -m -- "$p")
      case "$real" in "$GAME"|"$GAME"/*) ;; *) echo "outside the game folder: $p"; ok=1 ;; esac
    done <<< "$1"
    return $ok
  }
  local paths
  # First the project's own $paths (before Rojo reads anything), then every file Rojo would build in.
  paths=$("$BIN/lune" run "$HERE/project-paths.luau" "$GAME") || return 1
  inside "$paths" || return 1
  "$BIN/rojo" sourcemap default.project.json --include-non-scripts --output "$OUT/sourcemap.json" || return 1
  paths=$("$BIN/lune" run "$HERE/project-paths.luau" "$GAME" "$OUT/sourcemap.json") || { printf '%s\n' "$paths" | grep '^script source' ; return 1; }
  inside "$paths" || return 1
  # Specs may skip --!strict (analyze step), so none may ship in the place.
  local specs
  specs=$(printf '%s\n' "$paths" | grep -E '\.spec\.luau?$' || true)
  if [ -n "$specs" ]; then echo "spec file in the place (keep specs out of the mounted folders, e.g. in tests/):"; echo "$specs"; return 1; fi
}

step_lint() { [ ${#SOURCES[@]} -eq 0 ] || "$BIN/selene" --config "$SELENE_CFG" --no-summary "${SOURCES[@]}"; }
step_format() { [ ${#SOURCES[@]} -eq 0 ] || "$BIN/stylua" --check --config-path "$STYLUA_CFG" "${SOURCES[@]}"; }
# luau-lsp reports type errors only in files that opt in, so the analyze
# step makes the opt-in mandatory (T-35b): every non-spec .lua/.luau file
# starts with --!strict and has no other mode comment, and the game carries
# no .luaurc/.robloxrc/.config.luau (which can set nocheck, typeErrors=false
# or extra globals).
# Specs may stay nonstrict: the project step keeps them out of the place.
strict_ok() {
  local bad=0 f first rcs
  rcs=$(find . \( -name .luaurc -o -name .robloxrc -o -name .config.luau \) -print)
  if [ -n "$rcs" ]; then echo "a game may not carry its own Luau config (type checking is BuildParty's):"; echo "$rcs"; bad=1; fi
  for f in "${SOURCES[@]}"; do
    case "$f" in *.spec.lua|*.spec.luau) continue ;; esac
    IFS= read -r first < "$f" || true
    first=${first%$'\r'}
    if ! [[ "$first" =~ ^--!strict[[:space:]]*$ ]]; then
      echo "$f: the first line must be --!strict (type errors are only reported in strict mode)"; bad=1
    elif grep -qE '^[[:space:]]*--!(nocheck|nonstrict)' "$f"; then
      echo "$f: --!nocheck / --!nonstrict is not allowed (the file must stay --!strict)"; bad=1
    fi
  done
  return $bad
}
step_analyze() {
  [ ${#SOURCES[@]} -eq 0 ] && return 0
  local log rc strict=0
  strict_ok || strict=1
  log=$("$BIN/luau-lsp" analyze --platform roblox --sourcemap "$OUT/sourcemap.json" \
    --definitions "@roblox=$BIN/roblox.d.luau" --definitions "@testing=$HERE/config/testing.d.luau" \
    "${SOURCES[@]}" 2>&1); rc=$?
  # luau-lsp prints its own [INFO]/[WARN] start-up lines; keep the findings.
  printf '%s\n' "$log" | grep -v '^\[\(INFO\|WARN\)\]' || true
  [ $rc -eq 0 ] && [ $strict -eq 0 ]
}
# The runner's exit code alone is not enough: a spec that suspends Lune's
# main thread ends the process with 0 before any summary (T-35b). Pass only
# when the runner also wrote its result file, done with 0 failed.
step_test() {
  local result="$OUT/lune-result.json"
  rm -f "$result"
  "$BIN/lune" run "$HERE/test.luau" "$GAME" "$result" || return 1
  [ -f "$result" ] || { echo "roblox-test: the runner wrote no result (a spec ended the run early)"; return 1; }
  # The whole file must be the one result line (grep -x would pass if any one line matched).
  local body
  body=$(cat "$result")
  [[ "$body" =~ ^\{\"done\":true,\"passed\":[0-9]+,\"failed\":0\}$ ]] || { echo "roblox-test: result is not done with 0 failed: $(head -c 200 "$result")"; return 1; }
}
step_build() {
  local tmp="$OUT/.tmp-$NAME.rbxl"
  rm -f "$tmp"
  # Keep the place only if every script in it is exactly a checked .lua/.luau
  # file (verify-place.luau): whatever Rojo read (meta files, $properties,
  # models, sync rules), no unchecked code ships.
  if "$BIN/rojo" build default.project.json --output "$tmp" && [ -s "$tmp" ] \
    && "$BIN/lune" run "$HERE/verify-place.luau" "$GAME" "$tmp" "$OUT/sourcemap.json"; then
    mv -f "$tmp" "$OUT/$NAME.rbxl" && echo "built $OUT/$NAME.rbxl"
  else
    rm -f "$tmp" "$OUT/$NAME.rbxl"
    return 1
  fi
}

run_step project step_project
if [ ${#failed[@]} -gt 0 ]; then
  echo "roblox: 0/1 steps ok; failed: project (no other step ran)"
  exit 1
fi
for s in "${STEPS[@]}"; do run_step "$s" "step_$s"; done

total=$((${#STEPS[@]} + 1))
if [ ${#failed[@]} -eq 0 ]; then
  echo "roblox: $passed/$total steps ok"
  exit 0
fi
echo "roblox: $passed/$total steps ok; failed: ${failed[*]}"
exit 1
