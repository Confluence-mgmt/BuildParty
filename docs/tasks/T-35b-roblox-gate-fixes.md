# T-35b: Close the Roblox test-gate hole and the kits' rejoin bugs (high, S)

- Wave: 3 (M5) · Depends on: T-35 (PR 92), T-36 (PR 100) · Milestone: M5
- Allowed protected paths: none
- Source: read-only spot-check of PR 92 and PR 100 (Dec 18, about 04:00 UTC)
- Runs alongside T-37 (Roblox agents), which trusts `roblox-test`

## Problem

The spot-check found one HIGH and three MED bugs:

1. **H1.** One `coroutine.yield()` in a spec (or in game code a spec runs)
   suspends Lune's main thread, Lune exits 0, and `roblox-test`, `build` and
   `export` pass even when other tests failed.
2. **M1.** `luau-lsp analyze` only reports type errors in files that opt in
   with `--!strict`. A file with no header, `--!nocheck`, or a game `.luaurc`
   passes.
3. **M2.** Tycoon plots and arena board entries are keyed by UserId. A quick
   rejoin (two `Player` objects with one UserId) shares a plot, and the old
   session's leave frees the plot (and board entry) the new session holds.
4. **M3.** A quick rejoin loads the record from before the old session's
   final save, then the new session's leave overwrites the final save.

## Files you own

- `tools/roblox/test.luau`, `tools/roblox/check.sh`, `tools/roblox/README.md`
- `games/_roblox/{obby,arena,tycoon}/` (Game.luau, Main.server.luau, a new
  shared `Sessions.luau` and its spec, Game specs, KIT.md)
- `server/engines/roblox/adapter.ts`, `server/engines/roblox/adapter.test.ts`
- Docs: `docs/features/engines.md`, `docs/features/roblox-kits.md`,
  `docs/decisions/0036b-one-session-per-user.md`, `docs/progress/T-35b.md`

Stay off: `server/engines/` outside `roblox/` (T-37), `.github/`.

## Do

1. H1: run every test (and every spec file's top level) in its own
   coroutine; a test that is not `dead` after the resume fails ("yielded and
   never finished"). The runner writes `<out>/lune-result.json` with
   `done`, `passed`, `failed`; `step_test` fails unless the file exists and
   says done with 0 failed.
2. M1: the project step refuses a `.luaurc` (or legacy `.robloxrc`) anywhere
   in the game, any non-spec `.lua`/`.luau` file whose first line is not
   `--!strict`, and any spec file that Rojo would build into the place.
3. M2 + M3: one live session per UserId in every kit. A join for a user
   whose earlier session is still loading, playing or saving waits until
   that session's leave has finished its save, then loads. The tycoon
   places the character once a deferred join completes.
4. Cheap LOW items: L1 (export names the failed steps, no sandbox noise),
   L2 (export finds the place under the resolved folder name), L3 (a fresh
   mock layer per spec file), L4 (`newGame` skips `build/` only at the kit's
   top level), L5 (obby autosaves every 60 s), L7 (a freed tycoon plot goes
   to the longest-waiting player without one). L6 stays open.

## Acceptance checks (each a test, written first)

1. A spec that yields plus a spec that fails: `check.sh ... test` exits 1,
   `steps.txt` says `roblox-test: FAILED`, and `lune-result.json` counts the
   yielded test as failed. A missing or forged-looking result file fails the
   step.
2. A non-spec file without `--!strict`, a `.luaurc`, and a spec mounted into
   the place each fail the project step; all kits and smoke still pass.
3. Tycoon and arena: an overlapping rejoin never shares a plot or loses the
   new session's board entry; the next player gets a free plot.
4. Every kit: a rejoin during the old session's final save ends with the
   old session's values stored (cash 500, wins, best time), not defaults.
5. Adapter: export of a game with a lint failure names `roblox-lint`;
   export through a symlinked folder name works; `newGame` keeps
   `src/shared/build/`; one spec cannot change the mock for a later spec.

## Done when

- `ci` and `docs` are green; `make roblox-test` passes locally.
- docs/features pages updated with "Borrowed from"; decision 0036b written;
  docs/progress/T-35b.md lists done items and L6 as open.
