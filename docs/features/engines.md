# Engines

## What it does

Every Godot step (new game from a kit, check, GUT tests, full build, headless
play, screenshots, Web export, live-reload patches, the merge queue's check
of changed scripts) goes through one `EngineAdapter` interface. The harness,
gates, studio, live reload and party server never call Godot directly. A game
says its engine in `plan.json` and GameSoul.md; older games are Godot games.
Roblox (T-35) is the second adapter: a Roblox game is a Rojo project that is
linted, type-checked, unit-tested in Lune and built into an `.rbxl` place
file, with no Roblox account or Studio.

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
- `server/engines/roblox/adapter.ts` (T-35): `RobloxAdapter`. check =
  Selene, `stylua --check`, `luau-lsp analyze` (pinned Roblox definitions,
  Rojo sourcemap); test = Lune specs against a mock DataModel; build = all
  of those plus `rojo build`; export `rbxl` = the place file; kits = the
  folders in `games/_roblox/` (the T-36 starter kits: [Roblox starter kits](roblox-kits.md); party use: [Roblox in the group flow](roblox-group-flow.md)). Everything runs through
  `tools/roblox/check.sh`, started only by `roblox/run.ts` inside the
  harness sandbox (no network). A `project` step first refuses symlinks and
  any `$path` or built file outside the game folder, so a place never
  carries another folder's files. The build keeps the `.rbxl` only if every
  script in it is exactly a `.lua`/`.luau` file in the game, the files the
  lint, analyze and test steps check (`verify-place.luau` reopens the place
  with Lune; unknown classes fail closed). Export runs every step, and lint
  always uses BuildParty's Selene config. T-35b closed three holes: the
  test step passes only when the Lune runner wrote
  `<out>/lune-result.json` saying done with 0 failed (a spec that yielded
  used to end Lune with exit 0 before any summary; each test now runs in
  its own coroutine and an unfinished one fails); the analyze step refuses
  any non-spec `.lua`/`.luau` file whose first line is not `--!strict` (or
  that also carries `--!nocheck`/`--!nonstrict`) and any `.luaurc`, `.config.luau` or
  `.robloxrc`, since luau-lsp reports type errors only in strict files; and
  the project step refuses spec files that Rojo would build into the place.
  Each spec file gets a freshly loaded mock layer. A failed export names
  the failed steps (`failed: roblox-format`). Tools, pins and the mock layer:
  [tools/roblox/README.md](../../tools/roblox/README.md).
- Godot export targets: `web` and, since T-45, `desktop` (Windows, Linux,
  macOS unsigned, laid out for Steam): `server/engines/godot/export-desktop/`,
  see [Steam and desktop builds](steam.md). Its launcher `run.ts` is in the
  lint's `LAUNCHERS`; nothing outside `godot/` may call `exportDesktop`.
  The conformance suite skips the desktop export unless `BP_DESKTOP_EXPORT=1`
  (it runs in the `desktop-export` job).
- Decisions: [0034](../decisions/0034-m5-engines-prelaunch.md),
  [0035](../decisions/0035-roblox-toolchain.md),
  [0045](../decisions/0045-steam-desktop-exports.md). Tasks:
  [T-34](../tasks/T-34-engine-adapter.md),
  [T-35](../tasks/T-35-roblox-toolchain.md),
  [T-45](../tasks/T-45-steam-desktop.md).

## How to test it

- `make engines-test` (in `make test`): registry and lint tests, the
  conformance contract, then the conformance runtime checks on real Godot.
- `make roblox-test` (CI job `roblox`, in `make check`): installs the
  pinned Roblox tools, runs `tools/roblox/check.sh` on every place in
  `games/_roblox/`, then the Roblox conformance runtime checks and
  `roblox/adapter.test.ts` (a syntax error fails lint and analyze, a type
  error analyze, an unformatted file format, a failing spec test and is
  named; broken hidden or `build/` files fail too; a project mounting files
  from outside the game or holding a symlink fails the project step; script
  code from a model file, `.rbxmx`, sync rule, meta file (`.json`, `.jsonc`,
  escaped keys), `$properties` or a non-standard script class leaves no
  place;
  printed step lines from a spec change nothing; specs cannot reach Lune's
  libraries; the export is a real `.rbxl`). T-35b adds: a yielding spec
  (in a test, at load, or in an error's `__tostring`) fails test, build
  and export; the result file is required; a file without `--!strict`,
  with `--!nocheck`, or a `.luaurc` or `.config.luau` fails analyze; a spec inside the place
  fails project; one spec cannot change the mocks for the next; a failed
  export names its steps; export works through a symlinked folder name;
  `newGame` keeps a nested `build/` folder.
- `BP_ENGINE_RUNTIME` picks which engines' runtime checks run (`godot`,
  `roblox`, or a comma list).
- A new adapter adds one `conformance(...)` call with a fixture game in
  `server/engines/conformance.test.ts`.

## Limits

- Roblox has no headless play, screenshots or live reload (no headless
  Roblox on Linux; no Roblox live world in M5), and no changed-file check
  for the merge queue yet (T-38). Its evidence is lint, types, unit tests
  and a place build.
- The Roblox mock layer covers only what the smoke place uses (listed in
  `tools/roblox/README.md`); a spec that needs more errors by name until
  someone adds it. Mocks never yield (`WaitForChild` needs the child to
  exist, `task.wait` returns at once).
- Selene's Roblox globals are declared as `any`; type checks against the
  Roblox API come from luau-lsp.
- The live world runtime (game servers, world web builds) and the studio's
  kit copy are still Godot code; M5 has no Roblox live world.
- The gates CLI skips the playtest for an engine without headless play and
  reviews code evidence instead (T-37, [roblox-agents.md](roblox-agents.md));
  the studio still makes only Godot games (T-38).
- Publishing to Roblox (Open Cloud, `server/engines/roblox/opencloud/`,
  T-37) is built and mock-tested, and stays off until its keys exist.

## Borrowed from

- The interface: our own, over code already in the repo.
- Roblox: the open-source Roblox toolchain the community uses for
  file-based Roblox development, run unmodified: Rojo (MPL-2.0, project
  files to place files), Lune (MPL-2.0, Luau runtime outside Roblox),
  Selene (MPL-2.0, linter), StyLua (MPL-2.0, formatter) and luau-lsp (MIT,
  type checks with its generated Roblox API definitions). The spec style
  (`describe`/`it`/`expect`) follows TestEZ and Jest-Lua, the usual Roblox
  test frameworks; the runner and mocks are our own small code, so specs
  run in Lune with no Roblox Studio. Telling a finished test from a suspended
  one uses Luau's own `coroutine.status` (no test framework did it for
  us); the result file follows the usual CI pattern of trusting a test
  report file rather than only an exit code (JUnit XML, Jest's
  `--json --outputFile`).
