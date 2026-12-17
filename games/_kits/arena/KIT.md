# Kit: arena (shared world)

A top-down arena survivor: 2 to 6 friends hold out together against a swarm.
Flow slug `mp-arena`; recommended in a party for the `survivor` genre.

## Attribution

Copied from the Summer Engine template `2d-vampire-survivor-roguelike`
(<https://github.com/SummerEngine/template-2d-vampire-survivor-roguelike>,
commit `53197b89710d2212a3b9e117e59cfe897db1e2af`), MIT licence, kept in
`LICENSE`. Removed from the copy to keep it small: `downloads/`, `.summer/`
(its art bible moved to `docs/art-bible.md`), bleed backups and stride guide
images. BuildParty code lives in `kit/`.

## What changed

- `project.godot`: GL Compatibility, `Net` autoload first, main scene
  `res://kit/world.tscn`, an input map (`move_*` on WASD and arrows).
- One hero per connection, each with its own camera (only your own camera is
  current) and one orbiting saw. Owners send the move vector; the server moves
  heroes and runs the saws.
- Server-authoritative enemies and XP gems through two `MultiplayerSpawner`s
  (`EnemySpawner`, `GemSpawner`). Only the server deals damage; enemies chase
  the nearest hero; a killed enemy drops a gem; health, kind and kills sync.
- A hero that dies respawns at its spawn point (no game over in a party).
- Name tags, phone stick (no buttons needed: the saw is automatic).
- Limits: no level-up upgrades, extra weapons or boss yet.

## World state

`{kit: "arena", version: 2, next_id, enemies: {<id>: {kind, pos, health}}, gems: {<id>: {...}}, players: {<member id>: {pos, health, xp, kills, downs, name}}, legacy_players: {<name>: {...}}}`.
`set_state()` clears and respawns enemies and gems from the snapshot.

## Saves

The world saves itself on the game server (T-24b): `Persist` autosaves while friends play, on the last leave and on stop, and loads the newest save at start. What persists: enemies alive, gems on the floor, the spawner's next id, and each friend's place, health, XP, kills and downs. Not saved: saws (rebuilt per hero), velocity, hit blinks.
To make a new feature persist: give its node `get_state()`/`set_state()` with plain values only (numbers, bools, `pos`, `kind`; see `KitUtil.is_plain_entry`), like `kit/xp_gem.gd`, and keep it where `kit/world_state.gd` already looks, or add a section there (checked with `KitUtil.is_plain_section` before anything changes); a player stat goes in the player's `get_state()`/`set_state()`.
Changed a saved field's shape or meaning? Bump `STATE_VERSION` in `kit/world_state.gd` and add a `migrate_state(<old>, state)` step that returns the new shape, so old saves still load.
Players are keyed by member id (`addons/bp_kit/player_roster.gd`), never by display name; don't key anything else by name either. The member id is the server's: `Net.member_of(peer_id)` from the player's verified world ticket (T-24d); never take one from an RPC argument.
Check: `scripts/ci/check.sh games/_kits/arena` (GUT `tests/test_saves.gd`) and `make worlds-test` (real server killed and restored).

## Live edits

Enemy types are scenes in `kit/scenes/` (`Enemy`, `EnemyFast`,
`EnemyGiant`); the spawner picks them by kind. Every enemy, gem and hero has a
`bp_id` meta. Tune the swarm in `kit/spawner.gd`.

## Tests

`tests/test_arena_kit.gd` (GUT) and `kit/ci.json` (2-client convergence).
