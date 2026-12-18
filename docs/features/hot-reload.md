# Hot reload

## What it does

A merged change goes into the running world without anyone leaving: a live
patch for scenes, scripts and resources, or a fast restart with the world
snapshot for engine-level changes. A broken patch is rolled back.

## How it works

- `server/livereload/src/`: `classify.ts` (live patch or restart:
  `project.godot`, export presets, autoloads, `class_name` changes restart),
  `pack.ts` (`.pck` from `godot --export-pack` plus an undo pack),
  `livereload.ts` (one reload at a time per party, notices and status lines).
- In the game: `Reload` autoload `games/_shared/reload/` (download plus
  SHA-256, in-place reload, re-instance with `set_state()`, catch-up for late
  joiners, "world updating..." overlay).
- Party wiring `server/app/src/live.ts` (`LiveWorlds`; `BP_HOT_RELOAD=off`
  turns it off), members-only `GET /patches/:party/:file`
  (`server/app/src/patch.ts`).
- Decisions: [0020](../decisions/0020-hot-reload.md),
  [0020b](../decisions/0020b-live-wiring.md).

## How to test it

- `make livereload-test` (real Godot: live patch, late joiner, crash
  restart, broken patch, restart to a crashing build), `make live-world-test`.
- The crashing build in that suite must die before the main scene's
  `_ready` runs, where the kit's world starts listening (`OS.kill` on its
  own pid in an autoload's `_ready`; in Godot 4.6 autoloads are ready after
  the main scene entered the tree but before its `_ready`). A
  `get_tree().quit()` there still runs the first frame, the world listens for
  a moment, the host can call it running, and a reconnecting client logs a
  502 handshake: the CI flake T-15d fixed. To shake out timing flakes, run
  the suite with a few busy loops (`while :; do :; done &`) beside it.

## Limits

- One reload at a time per party; a restart drops clients for a few seconds.

## Borrowed from

Godot resource packs (`ProjectSettings.load_resource_pack`).
