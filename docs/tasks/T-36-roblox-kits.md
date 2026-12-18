# T-36: Roblox starter kits (obby, arena, tycoon)

- Wave: 3 (M5) · Depends on: T-35 · Milestone: M5
- Allowed protected paths: none (the `roblox` CI job checks every folder in `games/_roblox/`)
- Runs in parallel with T-37 (Roblox agents and publishing) and T-45 (Steam export)

## Goal

A group that picks Roblox starts from a real, original, multiplayer starter
place instead of the smoke canary: an obby, an arena or a tycoon. Each kit is
a Rojo project whose game logic sits in ModuleScripts tested in Lune, with
saving behind a DataStore module that tests replace with a fake.

## Files

- `games/_roblox/obby/`, `games/_roblox/arena/`, `games/_roblox/tycoon/`:
  one Rojo project each (`default.project.json`, `src/`, `tests/`, `KIT.md`).
  The brief named `games/_roblox/kits/`; T-35's adapter and the `roblox` CI
  job read `games/_roblox/<slug>/`, so the kits live there (no CI change).
- `server/engines/roblox/adapter.ts`: the kit labels and multiplayer flags
  that `RobloxAdapter.kits()` returns (one small map; T-37 owns the rest).
- `server/engines/roblox/adapter.test.ts`: the kit list test.
- Docs: `docs/features/roblox-kits.md`, `docs/progress/T-36.md`,
  `docs/decisions/0036-roblox-kits.md`.

## Acceptance checks (each becomes a test or CI step, written first)

1. Every kit passes `tools/roblox/check.sh` (project, Selene, StyLua,
   luau-lsp, Lune specs, `rojo build` to `.rbxl`) in the `roblox` CI job.
2. Obby: checkpoints only advance in order (no skipping, no going back),
   the finish stops the timer, best times only improve, respawn goes to the
   last checkpoint (the start pad after a finish), and every jump fits
   default Roblox movement.
3. Arena: the round state machine goes waiting, countdown, fighting,
   results, waiting; it needs the minimum players to start, falls back to
   waiting when players leave during the countdown, ends on the time limit,
   the kill target or too few players left (free-for-all, so "one side
   left" means fewer than the minimum players); score and leaderboard math (kills, assists,
   ties broken by fewer deaths, then name).
4. Tycoon: income ticks, buying only with enough cash, upgrades in their
   order, the rebirth multiplier.
5. Saving: each kit saves and loads through `Save` with a fake DataStore:
   round trip, defaults for a new player, a failed load never overwrites
   data, versioned data from an older version migrates, retries on error.
6. Key instances carry stable names and a `BPId` attribute so call-outs can
   map them later; a spec checks the ids are unique per kit.
7. `RobloxAdapter.kits()` lists obby, arena, tycoon (labelled,
   multiplayer) and smoke.

## Out of scope

- Roblox in the group flow (T-38), agent prompts and publishing (T-37).
- A mock for `Touched`, `DataStoreService` or remotes in `tools/roblox/mock`
  (T-35's file): kits inject those, so specs test the logic without them.
