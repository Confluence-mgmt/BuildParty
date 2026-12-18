# T-35: Roblox toolchain, smoke place and RobloxAdapter

- Wave: 2 (M5) · Depends on: T-34 · Milestone: M5
- Allowed protected paths: .github/workflows/, Dockerfile

## Goal

BuildParty can check, test and build a Roblox place from files, with the
same engine adapter interface (T-34) the harness and gates use for Godot.
No Roblox account, key or live world is needed: Open Cloud publishing stays
off (T-37), and screenshots and live reload are declared unsupported.

## Files

- `tools/roblox/`: pinned tool versions and checksums, `install.sh`,
  `check.sh` (the one script CI, workers and the adapter run), the Lune test
  runner `test.luau` and its Roblox API mock layer, default Selene and
  StyLua configs.
- `games/_roblox/smoke/`: a Rojo project (`default.project.json`) with a
  ServerScriptService script that spawns a part, a ModuleScript with pure
  score logic, a client LocalScript and `*.spec.luau` tests. `.rbxl` output
  is git-ignored.
- `server/engines/roblox/`: `RobloxAdapter` and its launcher.
- The Roblox parts of `Dockerfile` and `.github/workflows/ci.yml`.

## Acceptance checks (each becomes a test or CI step, written first)

1. Rojo, Lune, Selene, StyLua and luau-lsp are pinned with SHA-256
   checksums; `tools/roblox/install.sh` refuses a download whose checksum
   does not match; CI caches them; the Docker image has them. Licences are
   recorded in `tools/licenses/tools.json` (status "in use").
2. The smoke place passes `tools/roblox/check.sh games/_roblox/smoke`:
   Selene, `stylua --check`, `luau-lsp analyze` (Roblox definitions,
   Rojo sourcemap), Lune specs, `rojo build` to an `.rbxl`.
3. A broken copy (syntax error, failing spec, unformatted file) fails the
   matching step.
4. The Lune runner runs every `*.spec.luau` against a small, documented
   Roblox mock layer (`Instance.new`, `Vector3`, `game:GetService` for the
   services the smoke place uses), and reports a failing spec by name.
5. `RobloxAdapter` is registered and passes the T-34 conformance suite:
   the contract everywhere, the runtime checks in CI (capability skips for
   runHeadless, screenshot, liveReload).
6. CI: a `roblox` job runs check, test and build for every folder under
   `games/_roblox/`, uploads the `.rbxl`, and is required by `ci`.

## Out of scope

Kits (T-36), Roblox agents and Open Cloud publishing (T-37), Roblox in the
group flow (T-38), any live Roblox world.
