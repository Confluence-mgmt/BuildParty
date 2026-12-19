#!/usr/bin/env bash
# T-26c (decision 0026c): inside the running compose stack, as the app's own
# user, run the sandbox's real-Godot isolation tests through the root
# supervisor ("uid" mode): from inside an import, a web export and a game
# server, a probe script reaches none of the app's secrets (its /proc, the
# SQLite file, the data volume, the git store, the screenshots), cannot write
# outside its folders or (import, export) reach the network, and runs as its
# own uid; a fork bomb and a memory hog are killed. The same for the studio
# harness's worker tool processes (T-26e, kind "worker"), plus a real Godot
# build check of a worker's edit. Then the real app's own /proc entries are
# checked from a run too.
# T-26g (decision 0026g): the game-server probe must also fail to dial the app's
# port and the internet (the supervisor's egress lock), and tests/env.test.ts
# asks the live supervisor for runs with BASH_ENV and LD_PRELOAD (probe P2):
# both refused before anything runs as root.
set -euo pipefail
cd "$(dirname "$0")/.."
dc() { docker compose -p bp-ci "$@"; }

echo "-- supervisor mode and uid"
dc exec -T -u node app sh -c 'test -S "$BP_SANDBOX_SOCKET" && ls -ld /data | grep -q "^drwx------"' \
  || { echo "FAIL: no supervisor socket, or /data is not 0700" >&2; exit 1; }

echo "-- the isolation tests, through the supervisor"
dc exec -T -u node -e BP_PROBE_EXPECT_UID=1 -e BP_PROBE_DATA_ROOT=/data -e BP_SANDBOX=uid app sh -c \
  'cd /app/server/sandbox && node --experimental-strip-types --no-warnings=ExperimentalWarning --test --test-concurrency=1 tests/godot/isolation.test.ts tests/env.test.ts'

echo "-- studio worker tool processes (T-26e): only their workspace, through the supervisor"
dc exec -T -u node -e BP_PROBE_EXPECT_UID=1 -e BP_PROBE_DATA_ROOT=/data -e BP_SANDBOX=uid app sh -c \
  'cd /app/server/harness && node --import tsx --test --test-concurrency=1 tests/sandbox-jail.test.ts tests/isolation-cli.test.ts tests/godot/worker-jail.test.ts'

echo "-- the real app: its environ and the database, from inside a run"
dc exec -T -u node -e BP_SANDBOX=uid app node --experimental-strip-types --no-warnings=ExperimentalWarning /app/server/sandbox/tests/godot/app-probe.ts
echo "isolation: passed"
