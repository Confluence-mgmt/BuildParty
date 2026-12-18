# Engines

## What it does

Every Godot step (new game from a kit, check, GUT tests, full build, headless
play, screenshots, Web export, live-reload patches, the merge queue's check
of changed scripts) goes through one `EngineAdapter` interface. The harness,
gates, studio, live reload and party server never call Godot directly. A game
says its engine in `plan.json` and GameSoul.md; older games are Godot games.
Roblox (T-35) plugs in as a second adapter.

## How it works

- `server/engines/types.ts`: the interface. `supports` says, for each
  capability, whether the engine has it; optional members exist exactly when
  supported, so callers check `supports` and skip the rest.
- `server/engines/registry.ts`: `getEngine(id)`, `engineFor(gameDir)`,
  `engineOf(plan)`. A missing engine field means Godot; an unknown one is an
  error.
- `server/engines/godot/adapter.ts`: hands off to the existing launchers
  (harness sandbox `GodotChecks`, gates `GodotPlaytester`, live reload's
  `.pck` exporter, `webexport.ts`, `filecheck.ts`) and never starts a process
  itself.
- Decision: [0034](../decisions/0034-m5-engines-prelaunch.md). Task:
  [T-34](../tasks/T-34-engine-adapter.md).

## How to test it

- `make engines-test` (in `make test`): registry and lint tests, the
  conformance contract, then the conformance runtime checks on real Godot.
- A new adapter adds one `conformance(...)` call with a fixture game in
  `server/engines/conformance.test.ts`.

## Limits

- Only Godot has an adapter until T-35.
- The live world runtime (game servers, world web builds) and the studio's
  kit copy are still Godot code; M5 has no Roblox live world.
- The gates and studio stop with an error, rather than skip the playtest,
  for an engine without headless play (T-35 handles it).

## Borrowed from

Nothing: our own interface over code already in the repo.
