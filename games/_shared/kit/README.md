# Kit helpers (T-19)

Shared by every multiplayer kit in `games/_kits/`. Godot cannot load
`res://` files from outside a project, so each kit carries a copy in
`addons/bp_kit/`, made by:

```sh
python3 scripts/game/sync_kit.py games/_kits/<kit>   # or --all, --check
```

Never edit a copy: change this folder and run `sync_kit.py --all`
(`tests/games/test_kit_copies.py` fails on drift).

| File | What |
|---|---|
| `kit_boot.gd` | `KitBoot.start()` picks server, client or offline from the flags or the page URL; `wanted_name()`, `member_id()` (`--member=` / `?member=`, else a device id in `user://`), `wants_touch()` |
| `kit_util.gd` | `tag(node, id)` sets a stable name plus `bp_id` meta; `cell_id`; `clean_name`; `rounded` (compare states); state checks (`is_state_for`, `is_plain_section`, `is_player_section`, `is_member_id`) |
| `player_roster.gd` | T-24b: saved players keyed by member id for a WorldState: restores a hero when their member id is known, keeps friends who left, matches version 1 (name-keyed) saves by name once, lets a reconnect with the same id take over the live hero (the older connection becomes `<id>~2`, never saved) |
| `name_tag.gd` | A `Label` over a player: its synced `display_name`, "(you)" for your own |
| `touch_controls.gd` | Phone stick (drives `move_*`) and buttons (press any action), multi-touch |
| `ci_driver.gd` | The scripted run for `scripts/ci/kit_check.py`, and hold mode (`--ci-hold=<dir>`) for the real-Godot save tests in `server/worlds/tests/godot/kits.test.ts` (not exported) |

The kit contract (what `ci_driver.gd`, `kit_check.py` and later tasks rely
on) is in `games/_kits/README.md`.
