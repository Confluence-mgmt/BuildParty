extends GutTest
## T-24: world saves on mp-smoke. The pure helpers (envelope, parse, migrate,
## restore) and the Persist autoload (load the first save that works, write
## loaded.json, autosave while players are in, save on request, never save
## before loading).

const MAIN := preload("res://main.tscn")
const PersistLib := preload("res://addons/bp_persist/persist.gd")

var main: Node
var ws: Node
var dir := ""


func before_each() -> void:
	dir = OS.get_user_data_dir().path_join("persist-test-%d" % randi())
	DirAccess.make_dir_recursive_absolute(dir.path_join("out"))
	DirAccess.make_dir_recursive_absolute(dir.path_join("load"))
	Persist.configure({})  # off while the scene starts
	main = add_child_autofree(MAIN.instantiate())
	await wait_physics_frames(3)
	ws = main.get_node("WorldState")


func after_each() -> void:
	Persist.configure({})
	Net.leave()
	_rm(dir)


func _rm(path: String) -> void:
	if not DirAccess.dir_exists_absolute(path):
		return
	for d in DirAccess.get_directories_at(path):
		_rm(path.path_join(d))
	for f in DirAccess.get_files_at(path):
		DirAccess.remove_absolute(path.path_join(f))
	DirAccess.remove_absolute(path)


func _write(path: String, text: String) -> void:
	var f := FileAccess.open(path, FileAccess.WRITE)
	f.store_string(text)
	f.close()


func _saves() -> Array:
	return Array(DirAccess.get_files_at(dir.path_join("out"))).filter(
		func(n): return n.begins_with("save-") and n.ends_with(".json"))


# --- pure helpers ---------------------------------------------------------

func test_world_state_is_registered_for_persist() -> void:
	assert_eq(get_tree().get_first_node_in_group(&"bp_world_state"), ws)
	assert_eq(PersistLib.state_version_of(ws), 2)


func test_round_trip_keeps_the_counter_and_its_type() -> void:
	main.get_node("Counter").value = 5
	var text := PersistLib.to_json(PersistLib.snapshot(ws, "v-test", "manual", 1000))
	main.get_node("Counter").value = 0
	var r := PersistLib.restore(ws, text)
	assert_true(r.ok, str(r))
	assert_eq(main.get_node("Counter").value, 5)
	assert_eq(typeof(ws.get_state().counter), TYPE_INT)
	assert_eq(r.migrated_from, 0)
	assert_eq(r.game_version, "v-test")
	assert_eq(r.saved_at, 1000)


func test_envelope_fields() -> void:
	var env := PersistLib.snapshot(ws, "abc123", "autosave", 42)
	assert_eq(env.format, "buildparty-world")
	assert_eq(env.schema, 1)
	assert_eq(env.state_version, 2)
	assert_eq(env.game_version, "abc123")
	assert_eq(env.reason, "autosave")
	assert_eq(PersistLib.envelope({}, 1, "", "nonsense", 0).reason, "manual")


func test_exact_types_survive_json() -> void:
	var state := {"pos": Vector2(1.5, -2), "n": 3, "f": 3.0, "c": Color.RED, "list": [1, "a"]}
	var text := PersistLib.to_json(PersistLib.envelope(state, 1, "", "manual", 0))
	var p := PersistLib.parse(text)
	assert_true(p.ok)
	assert_eq(p.state, state)
	assert_eq(typeof(p.state.n), TYPE_INT)
	assert_eq(typeof(p.state.pos), TYPE_VECTOR2)


func test_parse_refuses_junk() -> void:
	assert_false(PersistLib.parse("not json").ok)
	assert_false(PersistLib.parse("[1]").ok)
	assert_false(PersistLib.parse('{"format": "other"}').ok)
	assert_false(PersistLib.parse('{"format": "buildparty-world", "schema": 9, "state_version": 1, "state": {}}').ok)
	assert_false(PersistLib.parse('{"format": "buildparty-world", "schema": 1, "state_version": 0, "state": {}}').ok)


func test_old_state_version_is_migrated() -> void:
	var text := PersistLib.to_json(PersistLib.envelope({"bumps": 4}, 1, "old-build", "stop", 7))
	var r := PersistLib.restore(ws, text)
	assert_true(r.ok, str(r))
	assert_eq(main.get_node("Counter").value, 4)
	assert_eq(r.migrated_from, 1)


func test_unknown_old_shape_is_refused_and_world_untouched() -> void:
	main.get_node("Counter").value = 9
	var text := PersistLib.to_json(PersistLib.envelope({"something": 1}, 1, "", "stop", 0))
	var r := PersistLib.restore(ws, text)
	assert_false(r.ok)
	assert_string_contains(r.error, "no migration from state 1 to 2")
	assert_eq(main.get_node("Counter").value, 9)


func test_newer_save_is_refused() -> void:
	var text := PersistLib.to_json(PersistLib.envelope({"counter": 1}, 3, "", "stop", 0))
	var r := PersistLib.restore(ws, text)
	assert_false(r.ok)
	assert_string_contains(r.error, "newer")


func test_migrate_chains_steps() -> void:
	var step := func(v: int, s: Dictionary) -> Variant:
		return {"n": int(s.n) + 1, "v": v + 1}
	var m := PersistLib.migrate({"n": 0}, 1, 4, step)
	assert_true(m.ok)
	assert_eq(m.state, {"n": 3, "v": 4})


# --- the Persist autoload -------------------------------------------------

func test_loads_the_newest_save_that_works_and_reports_it() -> void:
	_write(dir.path_join("load/00.json"), PersistLib.to_json(PersistLib.envelope({"counter": 99}, 3, "future", "stop", 3)))
	_write(dir.path_join("load/01.json"), PersistLib.to_json(PersistLib.envelope({"counter": 12}, 2, "build-b", "stop", 2)))
	_write(dir.path_join("load/02.json"), PersistLib.to_json(PersistLib.envelope({"counter": 5}, 2, "build-a", "stop", 1)))
	Persist.configure({"world-out": dir.path_join("out"), "world-load": dir.path_join("load")})
	await wait_physics_frames(3)
	assert_eq(main.get_node("Counter").value, 12)
	var report: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(dir.path_join("out/loaded.json")))
	assert_true(report.ok)
	assert_eq(report.file, "01.json")
	assert_eq(report.game_version, "build-b")
	assert_eq(report.skipped.size(), 1)
	assert_string_contains(report.notice, "older save")


func test_migrated_load_is_reported() -> void:
	_write(dir.path_join("load/00.json"), PersistLib.to_json(PersistLib.envelope({"bumps": 3}, 1, "old", "stop", 1)))
	Persist.configure({"world-out": dir.path_join("out"), "world-load": dir.path_join("load")})
	await wait_physics_frames(3)
	assert_eq(main.get_node("Counter").value, 3)
	assert_eq(int(Persist.load_report.migrated_from), 1)
	assert_string_contains(Persist.load_report.notice, "upgraded")


func test_no_save_starts_a_new_world_quietly() -> void:
	Persist.configure({"world-out": dir.path_join("out"), "world-load": dir.path_join("load")})
	await wait_physics_frames(3)
	assert_false(Persist.load_report.ok)
	assert_eq(Persist.load_report.notice, "")
	assert_eq(main.get_node("Counter").value, 0)


func test_never_saves_before_loading() -> void:
	Persist.configure({"world-out": dir.path_join("out")})
	assert_eq(Persist.save(ws, "manual"), "")  # load step has not run yet
	await wait_physics_frames(3)
	assert_ne(Persist.save(ws, "manual"), "")


func test_autosaves_while_a_player_is_in() -> void:
	Persist.configure({"world-out": dir.path_join("out"), "autosave": "0.1", "game-version": "g1"})
	main.get_node("Counter").value = 7
	await wait_seconds(0.5)
	var saves := _saves()
	assert_gt(saves.size(), 1, "expected several autosaves, got %s" % str(saves))
	var p := PersistLib.parse(FileAccess.get_file_as_string(dir.path_join("out/" + saves[0])))
	assert_true(p.ok)
	assert_eq(p.state.counter, 7)
	assert_eq(p.envelope.game_version, "g1")
	assert_eq(p.envelope.reason, "autosave")


func test_save_on_request_file() -> void:
	Persist.configure({"world-out": dir.path_join("out"), "autosave": "999"})
	await wait_physics_frames(3)
	main.get_node("Counter").value = 21
	_write(dir.path_join("out/request"), "save")
	await wait_seconds(0.5)
	assert_false(FileAccess.file_exists(dir.path_join("out/request")))
	var saves := _saves()
	assert_eq(saves.size(), 1)
	var p := PersistLib.parse(FileAccess.get_file_as_string(dir.path_join("out/" + saves[0])))
	assert_eq(p.envelope.reason, "request")
	assert_eq(p.state.counter, 21)


func test_saves_when_the_last_player_leaves() -> void:
	Persist.configure({"world-out": dir.path_join("out"), "autosave": "999"})
	await wait_physics_frames(3)
	main.get_node("Counter").value = 2
	Net.leave()  # offline: player 1 leaves
	await wait_physics_frames(2)
	var saves := _saves()
	assert_eq(saves.size(), 1)
	var p := PersistLib.parse(FileAccess.get_file_as_string(dir.path_join("out/" + saves[0])))
	assert_eq(p.envelope.reason, "last-leave")
