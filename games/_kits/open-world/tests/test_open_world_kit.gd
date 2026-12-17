extends GutTest
## T-19: the open-world kit's shared world, offline (this process is the
## authority): the seeded world, beacons and drones with ids, the
## server-run explorer, and the WorldState get_state/set_state round trip.

const WORLD := preload("res://kit/world.tscn")
const KitUtil := preload("res://addons/bp_kit/kit_util.gd")

var world: Node


func _make_world() -> void:
	world = add_child_autofree(WORLD.instantiate())
	await wait_for_signal(world.ready_to_play, 30)
	await wait_physics_frames(3)


func before_each() -> void:
	await _make_world()


func after_each() -> void:
	Net.leave()


func _me() -> Node:
	return world.get_node("Players/1")


func test_world_is_built_with_ids() -> void:
	assert_true(world.built)
	for i in world.BEACONS:
		var b: Node = world.things.get_node("beacon_%d" % i)
		assert_eq(String(b.get_meta(&"bp_id")), "beacon_%d" % i)
	for i in world.DRONES:
		assert_not_null(world.things.get_node_or_null("drone_%d" % i))


func test_offline_spawns_one_named_explorer() -> void:
	var me := _me()
	assert_true(me.is_in_group(&"player"))
	assert_eq(me.display_name, "Player 1")
	assert_eq(String(me.get_meta(&"bp_id")), "player_1")
	assert_true(me._third_person_camera.current, "third person, so you see friends")


func test_forward_input_walks_up_the_road() -> void:
	var me := _me()
	var start: Vector3 = me.position
	me.input_override = Vector2(0, -1)
	await wait_physics_frames(30)
	var moved: Vector3 = me.position - start
	assert_gt(moved.dot(world.start_forward), 2.0)


func test_bad_input_is_ignored() -> void:
	var me := _me()
	me.set_input(Vector2(NAN, 0), false, 0.0)
	me.set_input(Vector2.ZERO, false, INF)
	assert_eq(me._move, Vector2.ZERO)


func test_beacon_is_taken_once() -> void:
	var me := _me()
	var b: Node = world.things.get_node("beacon_3")
	b._on_body_entered(me)
	b._on_body_entered(me)
	assert_true(b.collected)
	assert_eq(me.beacons, 1)


func test_drone_bumps_a_close_explorer() -> void:
	var me := _me()
	var d: Node = world.things.get_node("drone_0")
	d.position = me.global_position + Vector3(0.5, 2.0, 0)
	await wait_physics_frames(3)
	assert_eq(me.bumps, 1)


func test_state_round_trip() -> void:
	var me := _me()
	world.things.get_node("beacon_2")._on_body_entered(me)
	world.things.get_node("drone_1").position += Vector3(5, 0, 5)
	me.position += Vector3(3, 0, -4)
	world.freeze()
	await wait_physics_frames(2)
	var saved: Dictionary = world.world_state.get_state()
	assert_eq(saved["kit"], "open-world")
	assert_eq(saved["players"][me.member_id]["beacons"], 1)

	world.free()
	Net.leave()
	await _make_world()
	world.freeze()
	assert_ne(KitUtil.rounded(world.world_state.get_state()), KitUtil.rounded(saved))
	assert_true(world.world_state.set_state(saved))
	await wait_physics_frames(1)
	assert_eq(KitUtil.rounded(world.world_state.get_state()), KitUtil.rounded(saved))


func test_set_state_refuses_another_world() -> void:
	var s: Dictionary = world.world_state.get_state()
	s["generator"]["seed"] = 99
	assert_false(world.world_state.set_state(s))
	assert_false(world.world_state.set_state({"kit": "arena", "version": 1}))


func test_malformed_state_is_refused_and_changes_nothing() -> void:
	world.freeze()
	var before: Variant = KitUtil.rounded(world.world_state.get_state())
	for bad in [
		{"kit": "open-world", "version": 2, "things": {"beacon_0": {"collected": true}, "drone_0": "x"}},
		{"kit": "open-world", "version": 2, "things": {"beacon_0": {"collected": true}}, "players": [1]},
		{"kit": "open-world", "version": 2, "generator": [1847]},
		{"kit": "open-world", "version": 2, "generator": {"seed": "1847"}},
		{"kit": "open-world", "version": 2, "players": {"m-ana": {"yaw": INF}}},
		{"kit": "open-world", "version": 2, "things": {"beacon_0": {"collected": [true]}}},
		{"kit": "open-world", "version": 2, "things": {"drone_0": {"pos": [1, 2, 3, 4]}}},
		{"kit": "open-world", "version": 2, "players": {"m-ana": {"beacons": [2]}}},
		{"kit": "open-world", "version": 2, "things": {"../Players/1": {"beacons": 99, "pos": [0, 500, 0]}}},
	]:
		assert_false(world.world_state.set_state(bad), str(bad))
	await wait_physics_frames(1)
	assert_eq(KitUtil.rounded(world.world_state.get_state()), before)


func test_set_state_runs_on_the_server_only() -> void:
	Net.leave()
	assert_false(Net.is_server())
	assert_false(world.world_state.set_state({"kit": "open-world", "version": 2,
		"things": {"beacon_0": {"collected": true}}}))
	assert_false(world.things.get_node("beacon_0").collected)
