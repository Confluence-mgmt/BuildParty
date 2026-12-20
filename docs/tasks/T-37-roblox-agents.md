# T-37: Roblox agents, reviewer evidence, Open Cloud adapters (off until keys)

- Wave: 3 (M5) · Depends on: T-35 · Milestone: M5
- Runs in parallel with T-36 (Roblox kits) and T-45 (Steam export)
- Allowed protected paths: none

## Goal

AI workers can change a Roblox game and the gates judge it without a
screenshot: the build check (lint, format, types, Lune tests, `rojo build`)
then a reviewer that sees code evidence instead of pictures. Roblox Open
Cloud (in-place Luau test runs and place publishing) is built and tested
against mocks, and stays off until Mike adds the keys.

## Files (owned)

- `agents/roblox-programmer/` (worker role for Roblox games)
- `.claude/skills/roblox/` (new, written by us, not vendored)
- `server/engines/roblox/opencloud/` (Open Cloud adapters, keyless dry mode)
- The gates' non-visual branch: `server/gates/src/nonvisual.ts` and its
  tests, plus the one line in `server/gates/src/cli.ts` that picks it when
  the engine has no playtester (the T-35 leftover: it threw before)
- `server/engines/roblox/luau-scan.ts` (shared Luau scanner, added in review)
- Review fix to T-35's Lune runner: `tools/roblox/test.luau` and the
  `step_test` line of `tools/roblox/check.sh` (a yielding spec ended the run
  early and passed), with its test in `server/engines/roblox/adapter.test.ts`
- Docs: `docs/features/roblox-agents.md`, decision 0037,
  `docs/progress/T-37.md`, the Roblox line in `docs/launch.md`

## Acceptance checks (each becomes a test or CI step, written first)

1. `agents/roblox-programmer/AGENT.md` loads with the harness agent loader
   and pulls in the `roblox` skill. Together they cover Luau style, the
   client and server split (never trust the client; RemoteEvents validated
   on the server), ModuleScript-first testable design, DataStore limits and
   `pcall`, no deprecated APIs, and Roblox community standards. A test
   checks each topic is there.
2. For an engine with no playtester, the gates run build, then skip the
   playtest gate (skipped, with a reason, not a failure), then the
   reviewer. The reviewer's evidence has: lint, format and type results,
   test results with names, a build success flag, a place tree summary
   (from the Rojo sourcemap plus the project JSON) and every server
   RemoteEvent/RemoteFunction handler with a note on unchecked client
   arguments. Its prompt says no visuals are available. `gates check` on a
   Roblox game no longer throws.
3. Open Cloud adapters, off unless their keys exist:
   - Luau Execution runs the game's spec files inside a real test place
     (needs `ROBLOX_API_KEY`, `ROBLOX_UNIVERSE_ID`, `ROBLOX_TEST_PLACE_ID`).
   - Place publish uploads the `.rbxl` (needs `ROBLOX_API_KEY`,
     `ROBLOX_UNIVERSE_ID`, `ROBLOX_PLACE_ID`).
   - Both report "skipped" with the missing key names and make no request
     without keys. Tests use a mocked HTTP layer: request shape, polling,
     failures, rate-limit retry.
4. Mocked-model harness test: the task "add a double-jump pad to the obby"
   runs through the RobloxAdapter (real tools, CI `roblox` job) and the
   gates pass a good change and fail a broken one: a Luau error (build),
   a failing spec (build) and a client-trusting remote (reviewer). A dry
   version of the same flow runs in the plain `test` job.

## Out of scope

Roblox kits (T-36), Roblox in the group flow and the studio's engine choice
(T-38, including `server/e2e/src/deps.ts` and choosing the worker role by
engine), real AI workers in the party (T-47), any live Roblox world, real
Open Cloud calls (no keys).
