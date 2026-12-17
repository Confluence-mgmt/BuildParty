# Reload: hot reload for a running world

One autoload, `Reload`, takes a change into a running BuildParty world
without anyone leaving the game (T-20, decision
`docs/decisions/0020-hot-reload.md`). The server side is `server/livereload`.

## Add it to a game

```sh
python3 scripts/game/sync_reload.py games/<name> --register
```

That copies `reload.gd` into `addons/bp_reload/` and adds, right after Net:

```ini
Reload="*res://addons/bp_reload/reload.gd"
```

Never edit `addons/bp_reload/`: change this folder and run
`sync_reload.py --all`. `tests/games/test_reload_copies.py` fails on a
drifted copy.

## What the game must do

- Its main scene connects in `_ready` when `Net.mode()` is `"none"` and
  keeps the connection otherwise (kits: `addons/bp_kit/kit_boot.gd`).
- Its world state is the node in group `bp_world_state`, else
  `<main scene>/WorldState`, with `get_state()` and `set_state(state) -> bool`
  (the T-19 kit contract). Players are keyed by name and restored when they
  appear.

## Flags (after `--`)

| Flag | Side | Does |
|---|---|---|
| `--reload-dir=<dir>` | server | Control folder: `request.json` in, `result-<seq>.json` and `status.json` out |
| `--reload-base=<id>` | both | The build this process is (web: `?base=`) |
| `--reload-restore=<file>` | server | Snapshot to put back once the world is up (restart path) |
| `--reload-patches=<file>` | server | Patches already live on this base, loaded before the world starts |
| `--reload-http=<origin>` | client | Where relative patch URLs live (desktop; the web uses its own origin) |
| `--reload-bases=<dir>` | client | Desktop only: `<dir>/<base>/` holds each full build for the restart path |
| `--reload-status=<file>` | both | Write what this peer sees every 0.25 s (tests) |

## How a live patch goes

1. Server to clients: `_prepare(patch)`. Clients download the `.pck` and
   check its SHA-256, then answer `_prepared_ack`.
2. Server: snapshot, `load_resource_pack(pck, true)`, reload the changed
   scripts in place and every other cached game script, test-instance the
   main scene. Any error: load the undo pack, reload, `_cancel` to clients.
3. Server: free the world, `_swap` to clients (or `_resync` to a client that
   was not ready), add a new world, `set_state(snapshot)`.
4. Clients: load the pack, reload, re-instance the main scene in the same
   frame, `_swapped_ack`. A client that fails leaves, catches up and joins
   again.

Restart path: the request `restart` writes the snapshot and sends
`_restarting`; clients show "world updating..." and try to join again every
0.5 s; once in, a client on another base reloads the page (web) or restarts
itself on `<reload-bases>/<base>/` (desktop).

## Signals and calls

- `Reload.version()`: `{base, patches: [ids]}`.
- `Reload.overlay_text()`: what the "world updating..." overlay says ("" when
  hidden).
- `reloaded(version)`: the world was re-instanced on a new version.
