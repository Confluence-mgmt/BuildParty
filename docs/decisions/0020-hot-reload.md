# 0020: Hot reload into the live world

Status: accepted (T-20). Builds on 0018 (netcode), 0019 (kit contract), 0022
(game hosting) and the hot-reload part of the M3 plan.

## Decision

- **Two paths, picked from the diff** (`server/livereload/src/classify.ts`):
  - *live patch*: scenes, scripts no autoload holds, resources (a texture's
    `.import` counts as the texture).
  - *restart*: `project.godot` (autoloads, input map, settings),
    `export_presets.cfg`, an autoload's script or scene and what it holds
    from load time on (`preload`, `extends "..."`, `ext_resource`), or a
    changed `class_name` (Godot reads the global class list once). A
    `load()` or `change_scene_to_file()` at run time does not count: it reads
    the patched file.
  - *none*: tests, docs, `.buildparty/`, or files only removed.
- **Patches are Godot's own packs.** `--export-pack` on a scratch copy of the
  merged game with one added preset (`export_filter="resources"`, the
  changed files, `script_export_mode=1`). Binary-token scripts with their
  `.remap` work both in the Web export and in a `--path` game server: after
  `load_resource_pack(pck, true)` Godot follows the new remaps. An undo pack
  of the files the patch replaces is built next to it, from LiveReload's
  mirror of what is live.
- **In place, then re-instanced.** Loading a script with
  `CACHE_MODE_IGNORE` recompiles the cached script object in place
  (instances keep their members); scenes and resources load with
  `CACHE_MODE_REPLACE`, so `preload()` constants see the new data. Every
  other cached game script recompiles too (constants are inlined into
  subclasses). Then the main scene is freed and instanced again, and
  `WorldState.set_state()` puts the snapshot back.
- **One ordered stream does the choreography.** The server frees its world
  (despawns go out), sends `_swap` to clients, then adds the new world
  (spawns go out after). Clients download and check the patch (SHA-256)
  first (`_prepare`), and on `_swap` load it and re-instance in the same
  frame, so the new spawns land in the new world. A patch that fails on the
  server is undone there before anything moved; clients get `_cancel`.
- **Restart path**: snapshot (`JSON.from_native`), the host starts the new
  build with `--reload-restore` and the same game token
  (`StartRequest.keepToken`, kept even when the last world crashed), clients see "world updating..." and re-instance
  their main scene until they get in again. A client on another base build
  reloads the page (web) or restarts itself on the new build (desktop,
  `--reload-bases`). If the new build does not come up, the old one starts
  again from the same snapshot.
- **Who takes part**: only clients on the server's version get `_prepare`
  and `_swap`, and acks count only for the patch in flight from a peer that
  was asked. A client not ready in time leaves (`_resync`) before the swap,
  so the new world's spawns never go to a closing connection. A client that
  is catching up ignores patch messages until it is done. T-54e: every
  connected client that was not asked also gets `_resync`, and a late swap
  ack for the patch that is live counts, so a client the server lost track
  of (its ack came after the timeout) is never left on an old version.
- **State that does not fit**: a live patch is refused when the world has no
  WorldState; if `set_state()` refuses the snapshot after the swap (a new
  level, a new state version) the change stays live, the world starts fresh
  and the notice says so (`stateLost`). The restart path reads the game's
  `restored.json` for the same.
- **Order with Persist (T-24)**: the restart snapshot is applied after
  Persist's load step (or 5 s), so the newer snapshot wins over the last save.
- **Versions**: a world is `{base, patches[]}`. Each client says `_hello`
  with its own; behind on patches = download them, leave, apply, join again
  (late joiners, a client whose download failed); another base = page reload.
  A crash restart loads the live patches again (`--reload-patches`) and
  ignores the request already in its control folder. A client of a Reload
  server that loses it unexpectedly tries to join again every 0.5 s for 60 s.
  A patch request that times out is checked against the server's status;
  when still unknown, the next change takes the restart path.
- **Wiring**: `LocalGameHost({ reload: liveReload.hook() })` gives each launch
  its project folder and flags; `runHarness({ onMerged })` calls
  `liveReload.apply()` after a merge; a failed reload marks the run failed
  with the error. Every reload ends with a Board notice and a status line
  (what changed, who asked, how long); a failure also appends a JSON line to
  the failure log for the debugger.

## Guesses (change freely)

5 s for clients to download a patch before the swap, 10 s for their swap
acks, 30 s for a restart until everyone is back, 0.5 s between reconnect
tries, 3 catch-up tries before a client gives up and says "reload the game".

## Why

Godot already has everything for patches (packs, remaps, in-place script
reload); building on its exporter means a patch is byte-for-byte what a full
export would ship. Re-instancing the whole main scene is simpler and safer
than patching single nodes, and the kit contract already makes the world's
state plain data.

## Limits

- Concurrent changes from many lanes are T-23: one reload at a time per party.
- An autoload holds what it loaded in `_ready` (the kit's GameManager music):
  changing such a file is live but the autoload keeps the old one until a
  restart.
- Removed files stay in the running world's packs until the next restart
  (nothing loads them).
- Callers start a tracked party's world with `liveReload.version(id).base`:
  another version label has no folder (`projectDir` is undefined).
- Web clients on the restart path reload the page, which serves the image's
  build: until per-party builds are served (follow-up), a restart-path change
  reaches web players only after the image is rebuilt.
