# Persist: world saves for BuildParty games

The group closes the game tonight; tomorrow the world is where they left it.
Two files, copied into each game's `addons/bp_persist/` by
`scripts/game/sync_persist.py` (never edit a copy; `tests/games/test_persist_copies.py`
fails on drift):

- `persist.gd`: pure helpers. Wrap `get_state()` in a versioned JSON
  envelope, parse it back, migrate old state shapes, restore with
  `set_state()`.
- `world_saver.gd`: the `Persist` autoload. On the game server it loads the
  world at start and saves it while people play. The app server
  (`server/worlds/`) keeps the files.

## Add it to a game

```sh
python3 scripts/game/sync_persist.py games/<name>
```

```ini
[autoload]

Net="*res://addons/bp_net/net.gd"
Persist="*res://addons/bp_persist/world_saver.gd"
```

Then give the game a WorldState node (the T-19 contract), for example
`games/mp-smoke/world_state.gd`:

```gdscript
extends Node
const STATE_VERSION := 2            # bump when the state's shape changes

func _ready() -> void:
    add_to_group(&"bp_world_state")  # how Persist finds it

func get_state() -> Dictionary:      # everything that must survive a restart
    return {"counter": int($"../Counter".value)}

func set_state(state: Dictionary) -> void:   # runs on the authority
    $"../Counter".value = int(state.get("counter", 0))

## Upgrade a save one step: from_version -> from_version + 1, or null.
func migrate_state(from_version: int, state: Dictionary) -> Variant:
    if from_version == 1 and state.has("bumps"):
        return {"counter": int(state.bumps)}
    return null
```

In mp-smoke players are not part of the state: they come back as new
connections. The T-19 kits do save players, keyed by member id (T-24b,
`games/_kits/README.md`). A `set_state()` that returns `false` counts as a
failed load: Persist tries the next older save.

## The save file

```json
{"format": "buildparty-world", "schema": 1, "state_version": 2,
 "game_version": "<build id or git tag>", "reason": "autosave",
 "saved_at": 1797465600, "state": <JSON.from_native(get_state())>}
```

`state` uses Godot's `JSON.from_native`, so ints stay ints and a `Vector2`
stays a `Vector2` after a round trip.

## When it saves and loads

Only when the server was started with world flags (the app server adds them,
see `server/worlds/README.md`):

| Flag | Meaning |
|---|---|
| `--world-out=<dir>` | Write saves here (`save-<unix ms>-<n>.json`, through a `.tmp` and a rename) |
| `--world-load=<dir>` | Candidates, tried in name order (`00.json` = newest); the first that loads wins |
| `--autosave=<seconds>` | Autosave interval while at least one player is in (default 30) |
| `--game-version=<id>` | Recorded in every save |

- **Load** once, on the first frame where the server and the WorldState
  exist. A save with an older `state_version` runs `migrate_state` step by
  step. A save from a newer state, or one with no migration, is skipped, and
  the next older one is tried. The result goes to `<out>/loaded.json`
  (`ok`, `file`, `migrated_from`, `game_version`, `saved_at`, `skipped`,
  `notice`); the notice is plain words for the Board.
- **Save**: every `--autosave` seconds while players are in; when the last
  player leaves; on a stop request (`<out>/request` containing `quit` saves
  and quits, `save` only saves); on a window close request. Never before the
  load step, so a slow start can't overwrite a good save with an empty world.

A server killed with no warning loses at most one autosave interval.

## Tests

- `games/mp-smoke/tests/test_persist.gd` (GUT): envelope, exact types,
  migration, refusals, the autoload's load order, autosave, request, last
  leave.
- `server/worlds/tests/godot/` (`make worlds-test`): the real mp-smoke server
  killed with `kill -9` restores within one autosave interval, plus round
  trip, migration, fallback and host restore.
