extends GutTest
## T-19: the arena kit's shared world, offline (this process is the
## authority): the server-run hero, enemies, XP gems, kill credit and the
## WorldState get_state/set_state round trip.

const WORLD := preload("res://kit/world.tscn")
const KitUtil := preload("res://addons/bp_kit/kit_util.gd")

var world: Node


func before_each() -> void:
	world = WORLD.instantiate()
	world.get_node("Spawner").auto_spawn = false
	add_child_autofree(world)
	await wait_physics_frames(3)


func after_each() -> void:
	Net.leave()


func _me() -> Node:
	return world.get_node("Players/1")


func test_offline_spawns_one_named_hero_with_a_saw() -> void:
	var me := _me()
	assert_true(me.is_in_group(&"player"))
	assert_true(me.is_mine())
	assert_eq(me.display_name, "Player 1")
	assert_eq(String(me.get_meta(&"bp_id")), "player_1")
	assert_true(me.get_node("Camera2D").enabled, "your own camera")
	assert_eq(me.get_node("SawSystem")._saws.size(), 1)


func test_input_moves_the_hero_on_the_server() -> void:
	var me := _me()
	var start: Vector2 = me.position
	me.input_override = Vector2.RIGHT
	await wait_physics_frames(10)
	assert_gt(me.position.x, start.x + 10.0)
	assert_eq(me.move_dir, Vector2.RIGHT, "synced move_dir drives everyone's animation")


func test_bad_input_is_ignored() -> void:
	var me := _me()
	me.set_input(Vector2(NAN, 0))
	assert_eq(me._input, Vector2.ZERO)
	me.set_input(Vector2(9, 0))
	assert_eq(me._input, Vector2.RIGHT, "clamped to length 1")


func test_enemy_has_an_id_and_chases_the_nearest_hero() -> void:
	var e: Node = world.spawner.spawn_enemy("fast", Vector2(400, 0))
	assert_eq(String(e.name), "enemy_1")
	assert_eq(String(e.get_meta(&"bp_id")), "enemy_1")
	assert_eq(e.kind, "fast")
	var d0: float = e.position.distance_to(_me().position)
	await wait_physics_frames(15)
	assert_lt(e.position.distance_to(_me().position), d0)


func test_kill_credits_the_hero_and_drops_a_gem_that_gives_xp() -> void:
	var me := _me()
	var e: Node = world.spawner.spawn_enemy("enemy", Vector2(600, 0))  # gem lands out of magnet range
	e.last_hit_by = me
	e.take_damage(1000.0)
	assert_eq(me.kills, 1)
	await wait_physics_frames(2)
	var gems: Array = world.spawner.gem_nodes()
	assert_eq(gems.size(), 1)
	gems[0].attract_to(me)
	await wait_physics_frames(75)  # ~510 px at 500 px/s
	assert_eq(me.xp, 1)
	assert_eq(world.spawner.gem_nodes().size(), 0)


func test_zero_health_respawns_the_hero() -> void:
	var me := _me()
	me.position = Vector2(500, 500)
	me.take_damage(me.max_health + 5.0)
	assert_eq(me.health, me.max_health)
	assert_eq(me.position, me.spawn_point)
	assert_eq(me.downs, 1)


func test_freeze_stops_everything() -> void:
	var e: Node = world.spawner.spawn_enemy("enemy", Vector2(300, 0))
	world.freeze()
	var me := _me()
	me.input_override = Vector2.DOWN
	var p0: Vector2 = me.position
	var e0: Vector2 = e.position
	await wait_physics_frames(10)
	assert_eq(me.position, p0)
	assert_eq(e.position, e0)


func test_state_round_trip() -> void:
	var me := _me()
	world.spawner.spawn_enemy("giant", Vector2(600, 200), 50.0)
	world.spawner.spawn_enemy("enemy", Vector2(-500, 100))
	world.spawner.drop_gem(Vector2(40, 400), 3, "", false)
	me.position = Vector2(-200, 60)
	me.kills = 4
	me.xp = 9
	world.freeze()
	var saved: Dictionary = world.world_state.get_state()
	assert_eq(saved["kit"], "arena")
	assert_eq(saved["enemies"].size(), 2)
	assert_eq(saved["gems"].size(), 1)

	world.free()
	Net.leave()
	world = WORLD.instantiate()
	world.get_node("Spawner").auto_spawn = false
	add_child_autofree(world)
	await wait_physics_frames(2)
	assert_ne(KitUtil.rounded(world.world_state.get_state()), KitUtil.rounded(saved))
	assert_true(world.world_state.set_state(saved))
	world.freeze()
	await wait_physics_frames(1)
	assert_eq(KitUtil.rounded(world.world_state.get_state()), KitUtil.rounded(saved))
	assert_eq(world.spawner.spawn_enemy("enemy", Vector2.ZERO).name, &"enemy_4", "ids continue after the saved ones")


func test_set_state_refuses_another_kit() -> void:
	assert_false(world.world_state.set_state({"kit": "platformer", "version": 1}))


func test_malformed_state_is_refused_and_changes_nothing() -> void:
	world.spawner.spawn_enemy("enemy", Vector2(300, 0))
	world.spawner.spawn_enemy("fast", Vector2(-300, 0))
	world.freeze()
	var before: Variant = KitUtil.rounded(world.world_state.get_state())
	var good := {"kind": "enemy", "pos": [1, 2], "health": 5.0}
	for bad in [
		{"kit": "arena", "version": 2, "enemies": {"a": good, "b": 5}},
		{"kit": "arena", "version": 2, "enemies": [1, 2]},
		{"kit": "arena", "version": 2, "gems": {"g": {"pos": [{}, 1]}}},
		{"kit": "arena", "version": 2, "players": {"m-ana": {"health": NAN}}},
		{"kit": "arena", "version": 2, "players": {"m-ana": {"health": "lots"}}},
		{"kit": "arena", "version": 2, "next_id": [3]},
		{"kit": "arena", "version": [1]},
		{"kit": "arena", "version": 2.5},
		{"kit": "arena", "version": 2, "players": {"m-ana": {"health": [1]}}},
		{"kit": "arena", "version": 2, "enemies": {"a": good, "b": {"kind": 5, "pos": [0, 0]}}},
		{"kit": "arena", "version": 2, "enemies": {"a": {"kind": "enemy", "pos": [0, 0], 5: "x"}}},
		{"kit": "arena", "version": 2, "gems": {"g": {"pos": [1]}}},
		{"kit": "arena", "version": 2, "gems": {"g": {"pos": [0, 0], "xp": "3"}}},
	]:
		assert_false(world.world_state.set_state(bad), str(bad))
	await wait_physics_frames(1)
	assert_eq(KitUtil.rounded(world.world_state.get_state()), before)


func test_restored_ids_never_collide_with_new_ones() -> void:
	assert_true(world.world_state.set_state({"kit": "arena", "version": 2, "next_id": 1,
		"enemies": {"enemy_12": {"kind": "enemy", "pos": [100, 0], "health": 5.0}}}))
	await wait_physics_frames(1)
	assert_eq(world.spawner.spawn_enemy("enemy", Vector2.ZERO).name, &"enemy_13")


func test_set_state_runs_on_the_server_only() -> void:
	world.spawner.spawn_enemy("enemy", Vector2(300, 0))
	await wait_physics_frames(1)
	var count: int = world.spawner.enemy_nodes().size()
	Net.leave()
	assert_false(Net.is_server())
	assert_false(world.world_state.set_state({"kit": "arena", "version": 2, "enemies": {}}))
	await wait_physics_frames(1)
	assert_eq(world.spawner.enemy_nodes().size(), count)
