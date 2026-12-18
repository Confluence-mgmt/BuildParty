# 0035: Roblox toolchain, mock layer and adapter (T-35)

Status: accepted (T-35, from decision 0034's M5 plan: Roblox through
Rojo, Lune, Selene, StyLua and luau-lsp, Open Cloud off until keys).
Later Roblox tasks (T-36 kits, T-37 agents and publishing, T-38 group
flow) build on these choices.

## Choices

- **Pins:** Rojo 7.8.0, Lune 0.11.2, Selene 0.33.0, StyLua 2.7.0,
  luau-lsp 1.71.0, plus luau-lsp 1.71.0's Roblox definitions
  (`globalTypes.d.luau`). Official Linux x86_64 release zips, each with a
  SHA-256 in `tools/roblox/tools.lock`. `install.sh` refuses a mismatch,
  caches by the lock's hash (CI cache key, Docker stage, adapter lookup all
  use the same hash), so bumping a tool is one line. Licences: four MPL-2.0,
  luau-lsp MIT; build tools only, run unmodified, never shipped in a game.
- **One script:** `tools/roblox/check.sh <game> [steps]` is what CI, a
  worker and the adapter run, like `scripts/ci/check.sh` for Godot. Steps:
  lint (Selene), format (`stylua --check`), analyze (`rojo sourcemap`, then
  `luau-lsp analyze --platform roblox`), test (Lune), build (`rojo build`).
  Every step runs even after a failure, and prints `roblox-<step>: ok|FAILED`.
  The adapter reads the step results from `<out>/steps.txt`, never from the
  output, which specs can print into.
- **A place holds only the game's own files.** A `project` step runs first
  and stops the run if it fails: no symlinks in the game, and every `$path`
  (nested `*.project.json` included) and every file in
  `rojo sourcemap --include-non-scripts` must resolve inside the game
  folder. Without it a project could mount `/data` or `/app` files into its
  `.rbxl` and carry them out in an export or a publish.
- **The built place is verified, not the inputs.** Rojo can set a script's
  Source from many places (meta files, `$properties`, model files, `.jsonc`,
  sync rules, JSON escapes), so checking input files can always be bypassed.
  The build step reopens the `.rbxl` with Lune's `@lune/roblox`
  (`tools/roblox/verify-place.luau`) and keeps it only if every
  `LuaSourceContainer` is a Script, LocalScript or ModuleScript and, at each
  instance path, the Sources are exactly the `.lua`/`.luau` files the
  sourcemap lists there, and every class is one the pinned Lune knows
  (fail closed on newer classes). So every script is exactly a game file
  that the lint, analyze and test steps check; export runs all steps, and
  lint always uses BuildParty's Selene config (a game's own could turn it
  off). (The project step also refuses scripts with no `.lua`/`.luau` file
  early, for a clearer message.)
- **Every Luau file is checked,** hidden files and `build/` folders
  included, because Rojo builds those in too.
- **Selene without Roblox's network std:** `selene generate-roblox-std`
  downloads an unpinned API dump at run time. Instead a small
  `roblox-lite` std declares the Roblox globals as `any`; type checks
  against the pinned Roblox API are luau-lsp's job. Selene still catches
  undefined globals, shadowing, unused values and parse errors.
- **Tests run in Lune against a mock DataModel.** The runner builds a fresh
  mocked DataModel per test from `default.project.json` with Rojo's file
  rules (`.server.luau` Script, `.client.luau` LocalScript, `.luau`
  ModuleScript, `init.*`), so game code keeps Roblox-style
  `require(ReplicatedStorage.Shared.Score)`. Mocks are small and listed in
  `tools/roblox/README.md`; anything not mocked errors by name instead of
  passing silently. Game logic belongs in ModuleScripts so most of it needs
  no mocks.
- **Spec code gets no Lune libraries.** Specs and game code load with
  `injectGlobals = false` and only the Luau standard library plus mocks: no
  `require` of `@lune/fs`, `net` or `process`, no `getfenv`. The adapter also
  runs `check.sh` in the harness sandbox (no network, writes only to the copy
  and the output folder), because Luau specs are party code.
- **Capabilities:** newGame, check, test, build, export (`rbxl`), kits.
  runHeadless, screenshot and liveReload are unsupported: there is no
  headless Roblox on Linux, and M5 has no Roblox live world. checkChanged is
  left out (the merge queue's rebase gate for Roblox comes with T-38).
- **Conformance runtime per engine:** `BP_ENGINE_RUNTIME` now names the
  engines whose runtime checks run (`godot`, `roblox`, or a comma list;
  `1` still means Godot), so `make engines-test` keeps running only
  Godot's and the `roblox` job only Roblox's.

## Handed on

- The gates CLI and the studio still stop with an error for an engine with
  no playtester. Skipping the playtest gate for Roblox (and what the
  reviewer sees instead of screenshots) is part of T-37, which wires Roblox
  into the agent pipeline.
- Open Cloud (Luau execution in a real place, place publish) is T-37 and
  stays off until `ROBLOX_API_KEY`, a universe id and a place id exist
  (parked in `docs/launch.md`).
