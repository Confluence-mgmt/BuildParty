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

`{kit: "open-world", version: 1, generator: {seed, chunks, chunk_size}, things: {<bp_id>: {...}}, players: {<name>: {...}}}`.
`set_state()` refuses a state made for another seed or size: changing the
terrain is a restart, not a state load.

## Live edits

Beacons and drones are scripts in `kit/` placed by `kit/world.gd`; each has a
`bp_id` meta (`beacon_0`, `drone_1`). Generator settings live on the
`WorldGenerator` node in `kit/world.tscn`.

## Tests

`tests/test_open_world_kit.gd` (GUT) and `kit/ci.json` (2-client convergence).
