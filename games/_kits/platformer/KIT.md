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
`{kit: "platformer", version: 1, level, things: {<bp_id>: {...}}, players: {<name>: {pos, hearts, coins, goals}}}`.
`set_state()` refuses another kit, version or level file, and applies a
player's saved state when that player (by display name) joins.

## Live edits

Gameplay lives in `kit/*.gd` and `kit/scenes/*.tscn`, not autoloads, so a
patch can swap one scene or script. Every node a player can point at has a
`bp_id` meta (`coin_5_7`, `player_<peer id>`). Change the level by editing the
ASCII file in `levels/`; the `LEGEND` in `kit/level.gd` maps letters to scenes.

## Tests

`tests/test_platformer_kit.gd` (GUT) and `kit/ci.json` (2 clients plus a late
joiner converge on the same world; driven by `scripts/ci/kit_check.py`).
