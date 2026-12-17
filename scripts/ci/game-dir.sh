#!/usr/bin/env bash
# Print the folder of a game or kit by its CI matrix name (T-19): games/<name>
# for a game, games/_kits/<name> for a multiplayer kit. Names are unique across
# both (tests/games/test_kits.py checks).
#   scripts/ci/check.sh "$(scripts/ci/game-dir.sh platformer)"
set -euo pipefail
name=${1:?usage: game-dir.sh <name>}
for dir in "games/$name" "games/_kits/$name"; do
  if [ -f "$dir/project.godot" ]; then echo "$dir"; exit 0; fi
done
echo "game-dir.sh: no games/$name or games/_kits/$name with a project.godot" >&2
exit 1
