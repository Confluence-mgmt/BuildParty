# Kit card: arena (shared world, `mp-arena`)

Cheat sheet for the lead and workers (T-54b). Long form: `KIT.md`.

## Scene tree (main scene `res://kit/world.tscn`)

- `World` (Node2D, `kit/world.gd`)
  - `Ground` (tiled sand), `Scatter` (props)
  - `Walls` (StaticBody2D): the arena is the square from -1500 to 1500 on x
    and y.
  - `Pickups`: XP gems `gem_<n>`; `Enemies`: `enemy_<n>` (both replicated by
    `MultiplayerSpawner`s made in `kit/spawner.gd` `setup()`).
  - `Players`: one hero per peer; offline the hero is `/root/World/Players/1`.
  - `Spawner` (`kit/spawner.gd`), `WorldState`, `HUD` (`Status`, `Stats` labels)

## Player

- `kit/scenes/Player.tscn`, script `kit/player.gd` (extends
  `scripts/player.gd`). Group `player`. `speed 160`, `max_health 100`
  (exports on `scripts/player.gd`); synced stats `health`, `xp`, `kills`,
  `downs`. Each hero owns one orbiting saw (`kit/saw.gd`, `kit/saw_system.gd`):
  attacks are automatic.
- Offline the hero reads the input map; online the owner sends
  `set_input(dir)` and the server moves it.

## Input actions

`move_left`, `move_right`, `move_up`, `move_down` (WASD and arrows).

## Spawn

- Heroes start on a 90 px ring around (0, 0): slot 0 at (90, 0).
- Enemies: `kit/spawner.gd` spawns in a ring 260 to 700 px around a random
  hero every `interval` 1.2 s, up to `max_alive` 20, after an
  `opening_burst` of 6. Kinds `enemy`, `fast`, `giant` (`kit/scenes/Enemy*.tscn`).
  Enemies are in group `enemies`.

## Where to add things

- New enemy kind: a scene in `kit/scenes/`, one entry in `SCENES` in
  `kit/spawner.gd`. Tune the swarm with the spawner's exports.
- New pickup: follow `kit/xp_gem.gd` (spawned through the gem spawner).
- UI: labels under `HUD` in `kit/world.tscn`, filled in `kit/world.gd`.
- Saved state: `get_state()`/`set_state()` with plain values (see `KIT.md`).

## Traps

- Only the server deals damage and spawns (`Net.is_server()`); clients
  animate synced values.
- Enemy positions come from the seeded RNG: a demo that needs an enemy in a
  place should check counts (`group enemies`) or hero stats, not one enemy.
- No level-ups, extra weapons or boss in the kit yet (the template's are
  unused).
