extends GutTest
## T-19: the platformer kit's shared world, offline (this process is the
## authority): level ids, the server-run hero, pickups, critters, and the
## WorldState get_state/set_state round trip.

const WORLD := preload("res://kit/world.tscn")

var world: Node


func before_each() -> void:
	world = add_child_autofree(WORLD.instantiate())
	await wait_physics_frames(3)


func after_each() -> void:
	Net.leave()


func _me() -> Node:
	return world.get_node("Players/1")


func _first(kind: String) -> Node:
	for n in world.level.get_children():
		if String(n.name).begins_with(kind + "_"):
			return n
	return null


func test_every_level_node_has_a_stable_bp_id() -> void:
	var count := 0
	for n in world.level.get_children():
		assert_true(n.has_meta(&"bp_id"), "%s has no bp_id" % n.name)
		assert_eq(String(n.get_meta(&"bp_id")), String(n.name))
		assert_true(String(n.name).count("_") == 2, "cell id like coin_12_5: %s" % n.name)
		count += 1
	assert_gt(count, 100, "level_01 places its blocks, coins, critters")
	assert_not_null(world.level.get_node_or_null("critter_25_8"), "the G in level_01 row 8, column 25")


func test_offline_spawns_one_named_hero() -> void:
	assert_eq(Net.mode(), "offline")
	var me := _me()
	assert_true(me.is_mine())
	assert_eq(me.display_name, "Player 1")
	assert_eq(String(me.get_meta(&"bp_id")), "player_1")
	assert_eq(me.spawn_point, world.level.spawn_point)
	assert_almost_eq(me.position.x, me.spawn_point.x, 0.01)
	assert_eq(world.player_count(), 1)


func test_hero_syncs_from_the_server() -> void:
	var s: MultiplayerSynchronizer = _me().get_node("Sync")
	assert_eq(s.get_multiplayer_authority(), 1)
	var props := s.replication_config.get_properties()
	for p in [":position", ":velocity", ":hearts", ":coins", ":display_name"]:
		assert_has(props, NodePath(p))


func test_input_runs_and_jumps_on_the_server() -> void:
	var me := _me()
	await wait_physics_frames(20)  # land on the ground first
	var start: Vector2 = me.position
	me.input_override = Vector2(1, -1)
	var top := start.y
	for i in 20:
		await wait_physics_frames(1)
		top = minf(top, me.position.y)
	me.input_override = Vector2.ZERO
	assert_gt(me.position.x, start.x + 20.0, "ran right")
	assert_lt(top, start.y - 20.0, "jumped")


func test_bad_input_is_ignored() -> void:
	var me := _me()
	me.set_input(NAN, false)
	assert_eq(me._input_x, 0.0)
	me.set_input(5.0, false)
	assert_eq(me._input_x, 1.0, "clamped")


func test_coin_is_taken_once_by_the_server() -> void:
	var me := _me()
	var coin := _first("coin")
	coin._on_body_entered(me)
	coin._on_body_entered(me)
	assert_true(coin.collected)
	assert_eq(me.coins, 1)
	await wait_seconds(0.4)
	assert_false(coin.visible, "hidden, not freed")
	assert_true(is_instance_valid(coin))


func test_stomped_critter_hides_and_keeps_its_node() -> void:
	var critter := _first("critter")
	assert_lt(critter.on_stomped(), 0.0, "returns the stomp bounce")
	assert_true(critter.dead)
	assert_eq(critter.on_stomped(), 0.0, "a dead critter can't be stomped twice")
	await wait_seconds(0.5)
	assert_true(is_instance_valid(critter))


func test_last_heart_respawns_instead_of_game_over() -> void:
	var me := _me()
	me.position += Vector2(200, 0)
	me.hearts = 1
	me.take_damage(me.position + Vector2(10, 0))
	assert_eq(me.hearts, me.MAX_HEARTS)
	assert_eq(me.position, me.spawn_point)


func test_freeze_stops_heroes_and_critters() -> void:
	world.freeze()
	var me := _me()
	var critter := _first("critter")
	var c0: Vector2 = critter.position
	me.input_override = Vector2.RIGHT
	var p0: Vector2 = me.position
	await wait_physics_frames(10)
	assert_eq(me.position, p0)
	assert_eq(critter.position, c0)


func test_state_round_trip() -> void:
	var me := _me()
	await wait_physics_frames(10)
	_first("coin")._on_body_entered(me)
	_first("critter").on_stomped()
	me.position = Vector2(500, 200)
	me.hearts = 2
	var saved: Dictionary = world.world_state.get_state()
	var my_id: String = me.member_id
	assert_eq(saved["kit"], "platformer")
	assert_eq(saved["players"][my_id]["coins"], 1)
	assert_eq(saved["players"][my_id]["name"], "Player 1")

	# A fresh world (as after a restart) gets the saved state back.
	world.free()
	Net.leave()
	world = add_child_autofree(WORLD.instantiate())
	await wait_physics_frames(2)
	assert_ne(KitUtil.rounded(world.world_state.get_state()), KitUtil.rounded(saved), "fresh world differs")
	assert_true(world.world_state.set_state(saved))
	await wait_physics_frames(1)
	var back: Dictionary = world.world_state.get_state()
	back["players"][my_id]["pos"] = saved["players"][my_id]["pos"]  # it fell a frame
	assert_eq(KitUtil.rounded(back), KitUtil.rounded(saved))


func test_set_state_refuses_another_kit() -> void:
	var before: Dictionary = world.world_state.get_state()
	assert_false(world.world_state.set_state({"kit": "arena", "version": 1}))
	assert_false(world.world_state.set_state({"kit": "platformer", "version": 2, "level": "res://levels/level_09.txt"}))
	assert_eq(KitUtil.rounded(world.world_state.get_state()), KitUtil.rounded(before))


func test_rejoining_friend_gets_their_state_when_they_appear() -> void:
	var saved: Dictionary = world.world_state.get_state()
	saved["players"] = {"m-ana": {"pos": [300.0, 100.0], "hearts": 2, "coins": 7, "goals": 1, "name": "Ana"}}
	world.world_state.set_state(saved)
	assert_eq(_me().coins, 0, "Player 1 is not Ana")
	var ana := _add_friend(2, "", "Ana")
	await wait_process_frames(2)
	assert_eq(ana.coins, 0, "not restored before the server knows who it is")
	ana.member_id = "m-ana"
	await wait_process_frames(2)
	assert_eq(ana.coins, 7)
	assert_eq(ana.hearts, 2)


## A second hero on peer `peer`, as if a friend had joined.
func _add_friend(peer: int, member: String, display: String) -> Node:
	var node: Node = preload("res://kit/scenes/Player.tscn").instantiate()
	node.name = str(peer)
	world._setup_player(node, peer, peer - 1)
	node.display_name = display
	node.member_id = member
	world.players.add_child(node)
	return node


const KitUtil := preload("res://addons/bp_kit/kit_util.gd")


func test_malformed_state_is_refused_and_changes_nothing() -> void:
	world.freeze()
	var before: Variant = KitUtil.rounded(world.world_state.get_state())
	var lvl: String = world.level_path
	for bad in [
		{"kit": "platformer", "version": 2, "level": lvl, "things": {"coin_5_7": {"collected": true}, "x": 5}},
		{"kit": "platformer", "version": 2, "level": lvl, "things": [1]},
		{"kit": "platformer", "version": 2, "level": lvl, "things": {"coin_5_7": {"collected": true}}, "players": 3},
		{"kit": "platformer", "version": 2, "level": lvl, "players": {"m-ana": {"hearts": [[1]]}}},
		{"kit": "platformer", "version": 2, "level": 7},
		{"kit": "platformer", "version": "one"},
		{"kit": "platformer", "version": 2, "level": lvl, "things": {"coin_5_7": {"collected": [true]}}},
		{"kit": "platformer", "version": 2, "level": lvl, "things": {"coin_5_7": {5: "x"}}},
		{"kit": "platformer", "version": 2, "level": lvl, "players": {"m-ana": {"coins": "7"}}},
		{"kit": "platformer", "version": 2, "level": lvl, "things": {"../Players/1": {"coins": 999, "pos": [5000, 5000]}}},
		{"kit": "platformer", "version": 2, "level": lvl, "things": {"/root": {"collected": true}}},
		{"kit": "platformer", "version": 2, "level": lvl, "things": {"%coin": {"collected": true}}},
		{"kit": "platformer", "version": 2, "level": lvl, "things": {"coin_5_7:collected": {"collected": true}}},
	]:
		assert_false(world.world_state.set_state(bad), str(bad))
	await wait_physics_frames(1)
	assert_eq(KitUtil.rounded(world.world_state.get_state()), before)


func test_set_state_runs_on_the_server_only() -> void:
	Net.leave()
	assert_false(Net.is_server())
	assert_false(world.world_state.set_state({"kit": "platformer", "version": 2, "level": world.level_path,
		"things": {"coin_5_7": {"collected": true}}}))
	assert_false(world.level.get_node("coin_5_7").collected)
