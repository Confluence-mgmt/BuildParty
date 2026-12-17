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

`{kit: "arena", version: 1, next_id, enemies: {<id>: {kind, pos, health}}, gems: {<id>: {...}}, players: {<name>: {...}}}`.
`set_state()` clears and respawns enemies and gems from the snapshot.

## Live edits

Enemy types are scenes in `kit/scenes/` (`Enemy`, `EnemyFast`,
`EnemyGiant`); the spawner picks them by kind. Every enemy, gem and hero has a
`bp_id` meta. Tune the swarm in `kit/spawner.gd`.

## Tests

`tests/test_arena_kit.gd` (GUT) and `kit/ci.json` (2-client convergence).
