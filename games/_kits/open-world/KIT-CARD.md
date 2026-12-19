# Kit card: open-world (shared world, `mp-open-world`)

Cheat sheet for the lead and workers (T-54b). Long form: `KIT.md`.

## Scene tree (main scene `res://kit/world.tscn`, 3D)

- `World` (Node3D, `kit/world.gd`)
  - `WorldEnvironment`, `Sun`, `SkyFill`, `WeatherSystem`
  - `WorldGenerator` (`scripts/world_generator.gd`): fixed seed 1847, 3 chunks
    of 128 m; `get_road_points()`, `get_height_at(x, z)`.
  - `Players`: one hero per peer; offline the hero is `/root/World/Players/1`.
  - `Things`: `beacon_0`..`beacon_7` (`kit/beacon.gd`, collected on touch) and
    `drone_0`..`drone_2` (`kit/drone.gd`, patrol and bump heroes).
  - `WorldState`, `WaitCamera` (until the terrain is built), `HUD`
    (`Status`, `Stats` labels)

## Player

- `kit/scenes/Player.tscn`, script `kit/player.gd` (extends the template's
  `scripts/movement_player.gd`). Group `player`. Exports on
  `scripts/movement_player.gd`: `walk_speed 9`, `sprint_speed 14`,
  `jump_velocity 9`, `jump_buffer_time 0.12`. Synced stats `beacons`, `bumps`.
- Up is +y; forward for a node is -z. Positions are metres.

## Input actions

`move_left`, `move_right`, `move_up`, `move_down`, `jump`, `camera_toggle` (V).

## Spawn

- The start point is road point 3, 3.2 m to the right of the road; heroes
  stand 2.5 m apart, facing up the road. Beacon 0 sits 6 m ahead of the first
  two heroes.

## Where to add things

- New thing in the world: a script in `kit/` placed in `_place_things()` of
  `kit/world.gd` under `Things`, tagged with `KitUtil.tag(node, "<kind>_<n>")`.
- UI: labels under `HUD` in `kit/world.tscn`.
- Generator settings: the `WorldGenerator` node in `kit/world.tscn`.
- Saved state: `get_state()`/`set_state()` with plain values (see `KIT.md`).

## Traps

- The terrain builds for 1 to 2 s before heroes spawn: start demo inputs
  after about 2000 ms, and give 3D checks a tolerance.
- The template's car is not networked; don't wire it in.
- Only the server moves heroes and collects beacons (`Net.is_server()`).
