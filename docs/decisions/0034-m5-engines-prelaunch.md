# 0034: M5 engines and pre-launch

Status: accepted (orchestrator call for M5, reversible). Copied from the M5
brief set by T-34; the T-34 section at the end records how the engine
adapter was built.

## Engine adapters

- The harness talks to engines only through an `EngineAdapter` interface. The adapter covers:
  - newGame(kit)
  - check (lint and typecheck)
  - test
  - build
  - runHeadless and screenshot (optional per engine)
  - export(target)
  - kits()
  - liveReload (optional)
  Godot is the first adapter, and its behaviour must not change.
- Roblox adapter toolchain (all open source, runs on Linux CI with no Roblox Studio):
  - Rojo to build .rbxl and .rbxlx from files;
  - Lune to run Luau tests outside Roblox, against small Roblox API mocks;
  - Selene for linting;
  - StyLua for formatting;
  - luau-lsp for type analysis.
  Pin versions and checksums. Before vendoring, check each one's current licence and that it allows commercial use.
- Roblox has no headless rendering on Linux, so Roblox evidence for the reviewer is lint, types, unit tests and a successful place build. When ROBLOX_API_KEY and a test place id exist, Roblox Open Cloud Luau Execution runs the tests inside a real place. It is OFF otherwise.
- Publishing to Roblox goes through the Open Cloud place publish API. It is OFF until ROBLOX_API_KEY, the universe id and the place id exist; until then the group downloads the .rbxl.
- Roblox games are not live-reloaded into a running shared world in M5. Friends play in Studio or a published place. This is documented as a limit.

## Steam readiness

- Godot desktop exports for Windows and Linux in CI. macOS export is built but marked unsigned (notarization needs Mike's Apple account later).
- SteamPipe layout: depot folders plus app and depot build VDF templates, generated per game. The upload step is OFF until STEAM_APP_ID and builder credentials exist (Mike only).
- GodotSteam (MIT) integration is optional, behind a feature flag. Check its current packaging for Godot 4.6.

## Pre-launch

- Observability: structured JSON logs, a /metrics endpoint in Prometheus format, and a request id on every log line. An ErrorReporter adapter sends to Sentry, OFF until SENTRY_DSN exists. There is an admin health page.
- Backups: a periodic SQLite snapshot (the online backup API) plus game repos (git bundle) go to the ObjectStore (local disk by default, R2 when keys exist), with retention. A restore drill runs in CI.
- Hosting stays on Fly, OFF until FLY_API_TOKEN exists (T-17). Nothing in M5 deploys.
- Legal pages are DRAFTS marked "needs lawyer review", for Mike to take to a lawyer. The licence page is generated from vendor/LICENSES.md, the package licences and asset manifests.

## T-34: how the engine adapter is built

- **Where:** `server/engines/` (its own npm package, no runtime deps).
  `types.ts` is the `EngineAdapter` interface, `registry.ts` picks an adapter
  (`getEngine(id)`, `engineFor(gameDir)`, `engineOf(plan)`),
  `godot/adapter.ts` is the Godot adapter, `conformance.ts` is the suite every
  adapter must pass.
- **Capabilities:** `supports` lists newGame, check, test, build,
  runHeadless, screenshot, export, kits and liveReload. newGame, check, build,
  export and kits are required; an adapter has the optional members (`test`,
  `runHeadless` + `playtester`, `screenshot`, `liveReload`) exactly when it
  says it supports them, and the conformance suite checks that. Callers ask
  `supports` first; today the gates CLI and the studio stop with a plain
  error when an engine has no playtester (letting the gates skip the
  playtest gate for such an engine is T-35's, with the Roblox adapter). `checkChanged` (the merge queue's check of changed
  files on top of the live game) is optional too.
- **Results keep their shapes:** check, test and build return the harness's
  `CheckResult`; play returns the gates' `PlaytestReport`. T-34 changes who
  calls Godot, not what comes back, so every M1 to M4 test is unchanged.
- **The adapter hands off, it never spawns.** Godot already ran through a
  few launchers: the harness sandbox (`GodotChecks`, `GodotPlaytester`), live
  reload's `.pck` exporter (`livereload/src/pack.ts`), the gallery web export
  and the merge queue's parse check. The adapter calls them; a lint test
  fails if adapter code starts a process. Two launchers moved, unchanged,
  into `server/engines/godot/` because only the adapter uses them now:
  `webexport.ts` (from `server/app/src/webbuild.ts`, re-exported there) and
  `filecheck.ts` (from `server/app/src/queue.ts`). T-26c turns each launcher's
  spawn into one `sandbox.runGodot(...)` call.
- **Callers use only the interface:** the harness (game folder check, CLI
  checks), the gates CLI (build gate and playtester), the studio pipeline
  (checks, playtester, baseline, kit check), live reload (import and patch
  hooks, injectable as `engine`), the party server's web build, dry kit copy
  and merge-queue rebase gate. A lint test fails on a direct
  `new GodotChecks`, `new GodotPlaytester`, `exportWeb`, `buildPack` or
  `importGame` outside the Godot adapter and the files that define them.
- **Engine field:** `plan.json` has `"engine": "godot"` and `GameSoul.md` has
  a `- **Engine:** godot` line, written by the flow. Both are optional in the
  schemas; a file without them is a Godot game (`engineOf`, `gameEngine`).
  The schema enum is `godot` and `roblox`; only Godot has an adapter until
  T-35, and `getEngine("roblox")` says so.
- **Left for later, on purpose:** the live world runtime (game servers in
  `server/gamehost`, and `LiveWorlds`' own world web builds in
  `server/app/src/live.ts`) stays Godot code: M5 has no Roblox live world.
  The studio's kit copy still runs the plan's validated `kit.setup` command.
  Moving `GodotChecks` and `GodotPlaytester` themselves into
  `server/engines/godot/` waits until T-26c's launcher lands, so both tasks
  don't rewrite the same spawn code at once.
