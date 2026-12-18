# T-15d: fix the flaky real-Godot checks blocking main

- Wave: incident · Depends on: none · Milestone: M3 follow-up
- Allowed protected paths: none

## Goal

Main's `test` job was red on 441e7e3, 2f22603 and cd02e24 in the same check
of `server/livereload/tests/godot/reload.test.ts`, "no unexpected errors in
any log". (3c484af was red on the docs index check, fixed by T-49b.) Open
PRs also hit `server/worlds/tests/godot/identity.test.ts:180` ("Sam A did
not get B's save", PR 83) in code they do not touch. Causes:

1. **502 on a client's reconnect (hot reload, 2 of 3 reds).** In "restart to
   a build that does not start", the crashing build called
   `get_tree().quit(3)` in an autoload's `_ready`. `quit()` ends the process
   only after the first frame, and in that frame the main scene's `_ready`
   runs `Net.start_server`, which listens. On a slow runner the game host's readiness
   probe connects in that moment and marks the world running; a client that
   reconnects then reaches a world already exiting and the /play proxy
   answers 502 ("world unreachable"). Reproduced locally under CPU load.
2. **mp-smoke walker timed from the connect (identity).** mp-smoke's
   `--ci-hold-s` walk started at `connected`, not when the client's square
   exists. On a slow runner the spawn lands most of the 1.5 s later, Sam A
   barely moves, and the "apart" wait (> 20 px) can pass with less margin
   than the 1 px drift the rejoin check allows. The kits already start the
   walk at the hero's first frame.
3. **A friend's hero seen as "Player 2" (worlds kits, found under load
   here).** In `kits.test.ts` "kill -9 mid-session", the wait "sees both
   Sams" passed as soon as both heroes existed, but display names are not in
   the save: each client sends its own after its hero spawns, so the other
   hero can show "Player N" for a moment. The wait now asks for both names.
4. **More than 3 sends to closing peers (hot reload, 1 of 3 reds).** Not
   reproduced in 10 local runs (0 such lines, idle or loaded). Left as is;
   see Out of scope.

## Files

- `server/livereload/tests/godot/reload.test.ts`: the crashing build ends
  itself with `OS.kill(OS.get_process_id())` in the autoload's `_ready`,
  before the main scene's `_ready` (where the kit listens), so it never
  listens. The test now asserts
  the host never reports that build running. The log check is unchanged.
- `games/mp-smoke/ci/ci_driver.gd`: the hold walk is timed from the first
  frame the client's own square exists.
- `server/worlds/tests/godot/kits.test.ts`: "sees both Sams" waits for both
  names to have arrived.
- `server/worlds/tests/godot/identity.test.ts`: the "apart" wait asks for
  `apart + drift`, so the later "did not get B's save" check follows from it.
- `docs/features/hot-reload.md`, `docs/progress/T-15d.md`.

## Acceptance checks (each becomes a test or CI step, written first)

- The crashing build in the reload test never reaches "running" (assertion
  in the test).
- `make livereload-test`'s real-Godot suite passes 5 times in a row locally
  under CPU load (6 busy loops on 4 cores), with no 502 handshake line.
  Before the fix the same load gave a 502 and the failure on the first run.
- `server/worlds` real-Godot suite passes 3 times in a row under the same load.
- No test is skipped, deleted or loosened; `ci` green.

## Out of scope

- The "sends to closing peers" count (cause 4). If it comes back, the likely
  source is `Net._refuse` closing a connected peer with the WebSocket peer's
  `disconnect_peer` (the peer stays in SceneMultiplayer's list until the next
  poll); `multiplayer.disconnect_peer` drops it at once but also hides
  `peer_disconnected`, so it needs its own task and tests.
- The /play proxy's status codes (502 stays "world unreachable").
