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
| D-005 | reactive | run | `live restart for .*: autoload .* removed` (a live change that only edits a script takes the restart path) | Godot's import writes `.uid` files into the live build copy; the merged folder never had them, so the diff saw a "removed" `.uid` beside an autoload script and picked the restart path, which reloads every web page. | `diffGames` ignores a removed `.uid` whose resource exists, unchanged, in both trees; kits commit their addon `.uid` files. | T-26 `server/livereload/tests/classify.test.ts` (uid case) and the world e2e (a jump change goes live as a patch, pages stay put) | 1 | mp-platformer |
| D-006 | reactive | export | `Node not found: "World/Level/.*"` in a web client; the world has no ground | The platformer kit builds its level from `levels/*.txt` at run time, but `export_presets.cfg` did not include `.txt`, so the Web export had no level while the server did. | `include_filter="levels/*.txt"` in the kit's export presets; any data file read at run time must be in the include filter. | T-26 `tests/games/test_kits.py::test_level_files_are_exported` and the world e2e (three browsers stand on the same ground) | 1 | mp-platformer |
| D-007 | reactive | export | Gallery Play shows "Dry build: the studio harness ran every task with fake workers" instead of the game | The party server's only `PlayBuilder` was T-15's dry status page, so every party build, playtest version and published game was that page; no test played a published game's real build. | `WebPlayBuilder` exports the game folder for the web with Godot (`GODOT`), the dry page only without Godot or when the export fails (logged, `<slug>.export.log`). | T-33 `server/app/tests/webbuild.test.ts` and the remix e2e (the published Godot build runs in the gallery's sandboxed frame) | 1 | mp-platformer |
| D-008 | reactive | playtest | A published version lacks a change that was live in the world before the freeze (e.g. jump still -560 after "make jumps higher") | The playtest freeze tagged the current game but copied `<playDir>/<slug>/`, written at the last plan build; requests and call-outs that went live after it never reached the version's page, the stored build or the gallery. | `rebuiltPreview` runs the party's builder on the frozen game before the version's page is copied; a failed rebuild logs and freezes the last build, as before. | T-33 `server/app/tests/webbuild.test.ts` and the remix e2e (the published remix jumps at -700) | 1 | mp-platformer |
| D-009 | reactive | export | Desktop builds and the SteamPipe `Desc` named "BuildParty kit: platformer" instead of the published game | The desktop exporter took the title from project.godot's `config/name`, which a party game keeps from its kit; nothing ever set it to the game's name. | The exporter takes a `title` option, else the GameSoul.md title (`.buildparty/` or an export's `recipe/`), and writes it into the build copy's `config/name`. | T-46 `server/engines/tests/desktop.test.ts` (title tests) and the M5 e2e (`Desc "Rooftop Relay bp-v1"`) | 1 | mp-platformer |

## Rules

Generalized from three or more entries with the same error code.

| Id | From entries | Check | Added |
|---|---|---|---|
