# T-20: hot reload into the live world

- Wave: M3 wave 3 (with T-21, T-24b) · Depends on: T-19, T-22 · Milestone: M3
- Allowed protected paths: none

## Goal

When a change passes the gates, everyone sees it in the running world within
2 minutes, without leaving the game.

## Files

- `server/livereload/` (new): diff, live-or-restart rules, `.pck` patch
  builder, control files, `LiveReload` orchestrator, tests, README
- `games/_shared/reload/` (new): the `Reload` autoload and README;
  `scripts/game/sync_reload.py`, `tests/games/test_reload_copies.py`
- Small additive changes: `server/harness` (`onMerged` after a merge),
  `server/gamehost` (`ReloadHook`, `LaunchInput.projectDir`,
  `StartRequest.keepToken`), `games/_shared/kit/kit_boot.gd` (a re-instanced
  world keeps its connection), `Makefile` target `livereload-test`
- `docs/decisions/0020-hot-reload.md`

## Do

1. Patch builder: after a harness merge, diff the game against the running
   version; export changed scenes, scripts and resources as a `.pck` patch
   (`--export-pack` with a filtered preset). Live-patchable: scenes, scripts
   not used as autoloads, resources. Restart-needed: autoloads,
   `project.godot`, input map, export settings.
2. Live patch: the server snapshots with `WorldState.get_state()`, loads the
   patch with `load_resource_pack(replace_files = true)`, re-instances the
   affected scenes and calls `set_state()`, and tells clients (patch URL) to
   do the same. Players keep their position and inventory.
3. Restart path: snapshot, start the new version, restore; clients
   reconnect on their own with a "world updating..." overlay, under 15 s.
4. Version tracking: the live world reports its version; late joiners get
   the current base plus its patches. Rollback (T-16) reuses the mechanism.
5. A Board notice and a status line per reload: what changed, who asked,
   how long.
6. Failure safety: a patch that fails on the server rolls back to the
   previous version and marks the task failed with the error (failure log
   for the debugger); a client that fails reconnects in full.
7. Tests: a kit with 2 headless clients: player speed (live), an autoload
   (restart), a broken patch (rollback); state kept, versions converge; time
   each path into `docs/PROGRESS.md`.

## Acceptance checks

- `ci` green with all three paths tested on at least one T-19 kit.
- The live patch path finishes in under 30 s in CI, from merge to clients
  updated.
- `docs/PROGRESS.md` updated; T-20 done.

## Out of scope

Concurrent changes from many lanes (T-23).
