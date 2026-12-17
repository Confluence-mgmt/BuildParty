# Debug log

The living debug protocol (format in
[decisions/0003-debug-protocol.md](decisions/0003-debug-protocol.md)).
Read it before diagnosing a failure. Add a row only after the fix is
verified; if the signature is already here, add one to its count and the
project instead of a new row.

## Entries

| Id | Kind | Stage | Signature | Cause | Fix | Verified by | Count | Projects |
|---|---|---|---|---|---|---|---|---|
| D-001 | reactive | build | `SCRIPT ERROR: Parse Error:` | A GDScript file no longer parses (a typo, a half-written function), so every scene that uses it fails to load. | Open the file and line in the error's "at: res://..." and fix the syntax there; do not touch other files. | T-07 fixture test (server/gates/tests/godot/fixtures.test.ts): broken copy rejected, fixed copy accepted | 1 | smoke |
| D-002 | reactive | playtest | `SCRIPT ERROR: Invalid access to property or key .* on a base object of type 'Nil'` | Code uses a node or variable that was never assigned (null), usually an @export or a get_node path that is empty. | Assign it (scene, @onready get_node with the right path) or guard with `if x:` before use. | T-07 fixture test (server/gates/tests/godot/fixtures.test.ts): broken copy rejected, fixed copy accepted | 1 | smoke |
| D-003 | reactive | playtest | `The player can't move` | The movement input no longer changes the player's position: the action is not read, the speed is zero, or the position update was removed. | Read the input map action (Input.is_action_pressed or get_axis) in `_process` or `_physics_process` and apply it to position or velocity, then move_and_slide for bodies. | T-07 fixture test (server/gates/tests/godot/fixtures.test.ts): broken copy rejected, fixed copy accepted | 1 | smoke |
| D-004 | reactive | playtest | `The game crashed after about \d+ s of play` | The engine itself died (a native crash or OS.crash), not a script error. | Find the last script frame in the GDScript backtrace in the log and remove the call that crashes; never loop on reloading resources. | T-07 fixture test (server/gates/tests/godot/fixtures.test.ts): broken copy rejected, fixed copy accepted | 1 | smoke |

## Rules

Generalized from three or more entries with the same error code.

| Id | From entries | Check | Added |
|---|---|---|---|
