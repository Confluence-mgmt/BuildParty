# Kit: open-world (shared world)

A small generated 3D world of roads and hills that 2 to 6 friends explore on
foot, collecting beacons and dodging drones. Flow slug `mp-open-world`;
recommended in a party for the `action3d` genre.

## Attribution

Copied from the Summer Engine template `3d-procedural-road-world`
(<https://github.com/SummerEngine/template-3d-procedural-road-world>, commit
`31494077cfad5a9c44685deb767d891ec68f2f05`), MIT licence, kept in `LICENSE`.
The generator and movement scripts are unchanged; BuildParty code lives in
`kit/`.

## What changed

- `project.godot`: GL Compatibility, `Net` autoload first, main scene
  `res://kit/world.tscn`, input map (`move_*`, `jump`, `camera_toggle`).
  The Android export preset was replaced by the Web preset.
- `kit/world.tscn` runs the generator with a fixed seed (1847) and a smaller
  world (3 chunks of 128 m, no interactive props) so every peer builds the
  same terrain in about 1 to 2 seconds before joining.
- One third-person hero per connection (extends the template's movement
  player). Owners send move, jump and facing; the server moves heroes.
- Server-authoritative beacons (8, collected on touch) and drones (3, bump
  heroes). Name tags as `Label3D`; phone stick plus Jump button.
- Limits: no car (the template's car is not networked yet); smaller world.

## World state

`{kit: "open-world", version: 2, generator: {seed, chunks, chunk_size}, things: {<bp_id>: {...}}, players: {<member id>: {pos, yaw, beacons, bumps, name}}, legacy_players: {<name>: {...}}}`.
`set_state()` refuses a state made for another seed or size: changing the
terrain is a restart, not a state load.

## Saves

The world saves itself on the game server (T-24b): `Persist` autosaves while friends play, on the last leave and on stop, and loads the newest save at start. What persists: the world's seed and size, beacons taken, drone places, and each explorer's place, heading, beacons and bumps. Not saved: velocity, the camera mode, weather and vehicles.
To make a new feature persist: give its node `get_state()`/`set_state()` with plain values only (numbers, bools, `pos`, `kind`; see `KitUtil.is_plain_entry`), like `kit/beacon.gd`, and keep it where `kit/world_state.gd` already looks, or add a section there (checked with `KitUtil.is_plain_section` before anything changes); a player stat goes in the player's `get_state()`/`set_state()`.
Changed a saved field's shape or meaning? Bump `STATE_VERSION` in `kit/world_state.gd` and add a `migrate_state(<old>, state)` step that returns the new shape, so old saves still load.
Players are keyed by member id (`addons/bp_kit/player_roster.gd`), never by display name; don't key anything else by name either. The member id is the server's: `Net.member_of(peer_id)` from the player's verified world ticket (T-24d); never take one from an RPC argument.
Check: `scripts/ci/check.sh games/_kits/open-world` (GUT `tests/test_saves.gd`) and `make worlds-test` (real server killed and restored).

## Live edits

Beacons and drones are scripts in `kit/` placed by `kit/world.gd`; each has a
`bp_id` meta (`beacon_0`, `drone_1`). Generator settings live on the
`WorldGenerator` node in `kit/world.tscn`.

## Tests

`tests/test_open_world_kit.gd` (GUT) and `kit/ci.json` (2-client convergence).
