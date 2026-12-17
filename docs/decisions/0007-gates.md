# 0007: Quality gates (build, playtest, reviewer, merge)

- Status: accepted
- Date: 2026-12-17
- Decided by: T-07 worker

## Context

The spec's quality ladder: no change reaches a friend's game unless it
builds, plays and matches the brief and the look. T-05 gave the harness a
health check and a code-blind judge. T-07 turns that into ordered gates
with a playtester and a debugger loop.

## Decision

1. **Gates live in `server/gates/`, behind one interface in the harness**
   (`GateRunner` in `server/harness/src/types.ts`). With `deps.gates` set,
   the harness runs build, playtest, reviewer, and merges only an accepted
   change; without it, the T-05 path (checks then judge) is unchanged.
   `server/gates` is its own package that imports the harness by relative
   path, so the harness never depends on it.
2. **The playtest is scripted, not a model session.** A GDScript main loop
   (`godot/playtest.gd`) plays the main scene at a fixed 30 fps for 10 game
   seconds, so timing is deterministic and a 10 s playtest takes about a
   second of machine time. It follows the agent-playtesting skill's probe
   loop: motion is only claimed from measured before and after positions.
   Cheap enough to run on every attempt; a model-driven exploratory
   playtest can come later behind the same `Playtester` interface.
3. **"Player can move"** = the first node in group `player` (else named
   `Player*`) moves differently while a movement action is held than with
   no input (above 4 px in 2D, 0.1 units in 3D). Games without such a node
   or actions skip the check rather than fail it.
4. **Any error line fails the playtest** (threshold 0, the same rule as the
   CI screenshot step). A crash or hang is detected from the exit status
   and the last heartbeat (every 0.25 s of game time).
5. **The game can print the playtester's own report lines** (same
   process). A nonce does not help: autoloads run before `playtest.gd`
   and can read any env var, file or argument handed to it (checked on
   4.6.3). So the report is trusted only when it is intact: exactly one
   start, setup and end, heartbeats strictly in order and leading up to the
   end, clean exit. A game that prints our tag fails closed.
6. **The reviewer is the T-05 judge grown up**: still one structured
   Messages API call, still code-blind, now also given the style bible,
   the frame contact sheet and the playtester's measured findings. Of the
   log it sees only the extracted error lines, never raw game output. It reads
   GameSoul and style bible from the untouched game, never the worker copy.
7. **Debugger loop on `docs/debug-log.md`**: rejections carry the matching
   entries (by gate and signature regex); a verified fix bumps the matching
   entry or appends a new one (opt-in, `--record-fixes`).
8. **Virtual display**: `scripts/ci/with-display.sh` starts Xvfb itself.
   `xvfb-run` waits for a SIGUSR1 that never arrives inside the harness
   sandbox's pid namespace and hangs; `GodotChecks` full mode now uses the
   wrapper too.

## Consequences

- CI runs the fixture tests with real Godot in the `test` job (Xvfb is
  installed by `make gates-test` when missing). The live reviewer check runs
  only from the manual `harness-live` workflow with the API key.
- The style bible is read when present (`.buildparty/style-bible.md`); M2
  owns creating it.
- The mocked reviewer in CI is pixel-based (share of pixels near the style
  bible's palette), so the wrong-palette fixture is caught from real
  screenshots, not a flag.
