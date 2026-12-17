# Kit: platformer (shared world)

A side-scrolling platformer that 2 to 6 friends play in the same level. Flow
slug `mp-platformer`; recommended in a party for the `platformer` and
`metroidvania` genres.

## Attribution

Copied from the Summer Engine template `2d-brario-platformer`
(<https://github.com/SummerEngine/template-2d-brario-platformer>, commit
`cf7426cdd48f243e501396530ccaf8549c4951ad`), MIT licence, kept in `LICENSE`.
The template's own scenes, scripts and art are unchanged; BuildParty code
lives in `kit/` and extends them.

## What changed

- `project.godot`: GL Compatibility renderer (web), `Net` autoload first,
  main scene `res://kit/world.tscn`, stretch `canvas_items` + aspect `expand`.
- `kit/world.tscn` builds the level from the template's ASCII level file with
  stable node names (`coin_5_7`) on every peer, then starts the network role
  (server, client or offline) through `addons/bp_kit/kit_boot.gd`.
- One hero per connection (`Net.spawn_players`). Owners send input
  (`set_input(x, jump)`), the server runs the physics; position, facing,
  animation, hearts and coins sync to everyone.
- Server-authoritative: coins, hearts, critters, moving platforms, crumble
  blocks and the goal door. Clients only show the synced result.
- Per-player name tag over each hero (`?name=` or `--name=`), with "(you)".
- Phone controls: stick plus Jump button (`addons/bp_kit/touch_controls.gd`),
  shown on touch screens or with `?touch=1`.
- Limits (guesses, fine for a first build): the boss tile `B` is skipped
  (not networked); one level; crumble-block shake is client-side only.

## World state

`WorldState.get_state()` returns
`{kit: "platformer", version: 2, level, things: {<bp_id>: {...}}, players: {<member id>: {pos, hearts, coins, goals, name}}, legacy_players: {<name>: {...}}}`.
`set_state()` refuses another kit, version or level file, and applies a
player's saved state when that player (by member id) joins.

## Saves

The world saves itself on the game server (T-24b): `Persist` autosaves while friends play, on the last leave and on stop, and loads the newest save at start. What persists: the level file, coins and hearts taken, critters stomped, and each friend's place, hearts, coins and goals. Not saved: velocity, crumble blocks (they grow back), moving platforms (they loop).
To make a new feature persist: give its node `get_state()`/`set_state()` with plain values only (numbers, bools, `pos`, `kind`; see `KitUtil.is_plain_entry`), like `kit/coin.gd`, and keep it where `kit/world_state.gd` already looks, or add a section there (checked with `KitUtil.is_plain_section` before anything changes); a player stat goes in the player's `get_state()`/`set_state()`.
Changed a saved field's shape or meaning? Bump `STATE_VERSION` in `kit/world_state.gd` and add a `migrate_state(<old>, state)` step that returns the new shape, so old saves still load.
Players are keyed by member id (`addons/bp_kit/player_roster.gd`), never by display name; don't key anything else by name either. The member id is the server's: `Net.member_of(peer_id)` from the player's verified world ticket (T-24d); never take one from an RPC argument.
Check: `scripts/ci/check.sh games/_kits/platformer` (GUT `tests/test_saves.gd`) and `make worlds-test` (real server killed and restored).

## Live edits

Gameplay lives in `kit/*.gd` and `kit/scenes/*.tscn`, not autoloads, so a
patch can swap one scene or script. Every node a player can point at has a
`bp_id` meta (`coin_5_7`, `player_<peer id>`). Change the level by editing the
ASCII file in `levels/`; the `LEGEND` in `kit/level.gd` maps letters to scenes.

## Tests

`tests/test_platformer_kit.gd` (GUT) and `kit/ci.json` (2 clients plus a late
joiner converge on the same world; driven by `scripts/ci/kit_check.py`).
