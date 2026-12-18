#!/usr/bin/env bash
# T-45: the desktop-export CI job for one game (scripts/ci/export-desktop.sh games/_kits/platformer).
# Through the server's own exporter (GodotAdapter.desktop, server presets,
# sandboxed like the party server's exports), into build/ci/<game>/:
#   desktop/       Windows .exe, Linux executable, macOS .app (unsigned), zips, desktop.json
#   run.log        the exported Linux build, headless for 5 s (150 frames at 30 fps): must exit 0 with no errors
#   desktop.png    a frame from the exported Linux build (Movie Maker, under a virtual display)
#   steam/         the SteamPipe layout (dry: Preview, placeholder ids)
# then tools/steam/upload.sh, which skips without Mike's Steam ids and login token.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
bp_game "$@"
if [ -z "${GODOT:-}" ]; then GODOT=$("$HERE/install-godot.sh" --desktop-templates); else "$HERE/install-godot.sh" --desktop-templates > /dev/null; fi
export GODOT
slug=$(tr 'A-Z_' 'a-z-' <<< "$NAME")
desk=$OUT/desktop
rm -rf "$desk" "$OUT/steam" "$OUT/movie"

for d in server/harness server/gates server/flow server/gamehost server/livereload server/mergequeue server/engines; do
  [ -d "$ROOT/$d/node_modules" ] || (cd "$ROOT/$d" && npm ci --no-audit --no-fund --loglevel=error)
done
(cd "$ROOT/server/engines" && node --import tsx godot/export-desktop/cli.ts "$GAME" "$desk" --slug "$slug" --version "ci-${GITHUB_SHA:-local}") > "$OUT/desktop.json.out"

# The executables exist.
exe=$desk/windows/$slug.exe
elf=$desk/linux/$slug.x86_64
app=$desk/macos/$slug.app
[ -s "$exe" ] && [ "$(head -c2 "$exe")" = "MZ" ] || { echo "FAIL: no Windows executable at $exe" >&2; exit 1; }
[ -x "$elf" ] || { echo "FAIL: no Linux executable at $elf" >&2; exit 1; }
[ -d "$app/Contents/MacOS" ] || { echo "FAIL: no macOS app at $app" >&2; exit 1; }
for p in windows linux macos; do [ -s "$desk/$slug-$p.zip" ] || { echo "FAIL: no $slug-$p.zip" >&2; exit 1; }; done
ls -la "$desk" "$desk"/*/

# The Linux build runs headless for 5 s without errors.
home=$(mktemp -d)
set +e
HOME=$home timeout 60 "$elf" --headless --max-fps 30 --quit-after 150 > "$OUT/run.log" 2>&1
code=$?
set -e
cat "$OUT/run.log"
[ "$code" -eq 0 ] || { echo "FAIL: the exported Linux build exited $code" >&2; exit 1; }
bp_fail_on_errors "$OUT/run.log"
echo "PASS: exported Linux build ran headless for 150 frames at 30 fps"

# A frame from the exported build itself (visual proof, CLAUDE.md rule 7).
mkdir -p "$OUT/movie"
set +e
HOME=$home timeout 120 "$HERE/with-display.sh" "$elf" --rendering-driver opengl3 --audio-driver Dummy \
  --write-movie "$OUT/movie/f.png" --fixed-fps 30 --quit-after 90 > "$OUT/movie.log" 2>&1
code=$?
set -e
rm -rf "$home"
shot=$(ls "$OUT"/movie/f*.png 2>/dev/null | sort | tail -n1 || true)
if [ "$code" -ne 0 ] || [ -z "$shot" ]; then cat "$OUT/movie.log"; echo "FAIL: no frame from the exported Linux build (exit $code)" >&2; exit 1; fi
cp "$shot" "$OUT/desktop.png"
echo "PASS: frame from the exported Linux build -> $OUT/desktop.png"

# SteamPipe layout (dry) and the upload step (skips without Mike's keys).
node "$ROOT/tools/steam/steampipe.mjs" layout --builds "$desk" --out "$OUT/steam"
cat "$OUT/steam/scripts/app_build.vdf"
"$ROOT/tools/steam/upload.sh" "$desk"
echo "PASS: desktop export $NAME -> $desk, SteamPipe layout -> $OUT/steam"
