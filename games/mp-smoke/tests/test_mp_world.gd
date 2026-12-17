extends GutTest
## T-18: the mp-smoke world in offline mode (this process is the authority):
## the spawn helper adds the local player, input moves it on the authority,
## the counter bumps, and the sync helper builds a synchronizer per node.

const MAIN := preload("res://main.tscn")

var main: Node


func before_each() -> void:
	main = add_child_autofree(MAIN.instantiate())
	await wait_physics_frames(3)


func after_each() -> void:
	Net.leave()


func test_net_autoload_is_offline_authority() -> void:
	assert_eq(Net.mode(), "offline")
	assert_true(Net.is_server())
	assert_eq(Net.my_id(), 1)
	assert_eq(Net.players(), [1])


func test_offline_spawns_one_local_player() -> void:
	var players := get_tree().get_nodes_in_group(&"player")
	assert_eq(players.size(), 1)
	var p = players[0]
	assert_eq(String(p.name), "1")
	assert_true(p.is_mine())
	assert_not_null(main.get_node("Players/PlayerSpawner"))


func test_player_has_sync_from_the_server() -> void:
	var p = main.get_node("Players/1")
	var s: MultiplayerSynchronizer = p.get_node("Sync")
	assert_eq(s.get_multiplayer_authority(), 1)
	assert_eq(s.replication_config.get_properties(), [NodePath(":position"), NodePath(":color"), NodePath(":member_id")])


# T-24d: who a player is comes from Net (offline: "local"), set by the authority.
func test_member_id_comes_from_net() -> void:
	var p = main.get_node("Players/1")
	assert_eq(Net.member_of(1), "local")
	assert_eq(p.member_id, "local")
	assert_eq(Net.peer_of("local"), 1)
	assert_eq(Net.member_of(99), "", "unknown peers are nobody")


# T-24d: places are saved per member, and a member who comes back stands there.
func test_places_are_kept_per_member() -> void:
	var ws = main.get_node("WorldState")
	var p = main.get_node("Players/1")
	p.position = Vector2(300, 200)
	var state: Dictionary = ws.get_state()
	assert_eq(state.places, {"local": [300.0, 200.0]})
	assert_true(ws.set_state({"counter": 2, "places": {"local": [100, 150], "m-ben": [400.0, 120.0]}}))
	assert_eq(p.position, Vector2(100, 150), "the online player is moved to their saved place")
	assert_eq(ws.place_of("m-ben"), Vector2(400, 120))
	assert_eq(ws.get_state().places["m-ben"], [400.0, 120.0], "friends who are away keep their place")


func test_bad_places_are_refused() -> void:
	var ws = main.get_node("WorldState")
	for bad in [{"places": []}, {"places": {"../x": [1, 2]}}, {"places": {"m-a": [1]}}, {"places": {"m-a": ["1", 2]}}, {"places": {"m~2": [1, 2]}}]:
		assert_false(ws.set_state(bad), str(bad))


func test_input_moves_player_on_the_authority() -> void:
	var p = main.get_node("Players/1")
	var start: Vector2 = p.position
	p.input_override = Vector2.RIGHT
	await wait_physics_frames(10)
	p.input_override = Vector2.ZERO
	await wait_physics_frames(2)
	assert_gt(p.position.x, start.x + 10.0)
	assert_almost_eq(p.position.y, start.y, 0.01)


func test_player_stays_inside_the_world() -> void:
	var p = main.get_node("Players/1")
	p.set_input(Vector2(-1, 1))  # local call on the authority
	for i in 10:
		p.step(1.0)  # the authority's step, as if a second passed each time
	assert_eq(p.position, Vector2(p.WORLD.position.x, p.WORLD.end.y))


func test_frozen_player_ignores_input() -> void:
	var p = main.get_node("Players/1")
	p.frozen = true
	p.input_override = Vector2.DOWN
	var start: Vector2 = p.position
	await wait_physics_frames(5)
	assert_eq(p.position, start)


func test_non_finite_input_is_ignored() -> void:
	var p = main.get_node("Players/1")
	var start: Vector2 = p.position
	p.set_input(Vector2(NAN, 0))
	p.set_input(Vector2(INF, 1))
	p.step(1.0)
	assert_eq(p.position, start)


func test_leave_removes_spawned_players() -> void:
	Net.leave()
	await wait_physics_frames(2)
	assert_eq(get_tree().get_nodes_in_group(&"player").size(), 0)


func test_spawner_disconnects_when_world_is_freed() -> void:
	# Regression (review of PR 24): spawn_players' handlers outlived the world.
	var joined := Net.player_joined.get_connections().size()
	main.free()
	assert_eq(Net.player_joined.get_connections().size(), joined - 1)
	assert_eq(Net.player_left.get_connections().size(), 0)
	main = null


func test_spawner_reconnects_when_world_is_re_added() -> void:
	# Empty the world first: Godot's replication cannot re-add a subtree that
	# holds already-spawned nodes (engine error), which is not Net's concern.
	Net.leave()
	await wait_physics_frames(2)
	var parent := main.get_parent()
	parent.remove_child(main)
	assert_eq(Net.player_left.get_connections().size(), 0)
	parent.add_child(main)
	assert_eq(Net.player_left.get_connections().size(), 1)
	Net.start_offline()
	await wait_physics_frames(3)
	assert_eq(get_tree().get_nodes_in_group(&"player").size(), 1)


func test_counter_bumps_on_the_authority() -> void:
	var counter = main.get_node("Counter")
	assert_eq(counter.value, 0)
	counter.request_bump()
	counter.request_bump()
	assert_eq(counter.value, 2)


func test_sender_owns_local_calls_on_authority() -> void:
	assert_true(Net.sender_owns(main.get_node("Players/1")))


func test_state_reports_what_this_process_sees() -> void:
	var s: Dictionary = main.state()
	assert_eq(s.mode, "offline")
	assert_eq(s.players, 1)
	assert_true(s.positions.has("1"))
	assert_eq(s.counter, 0)
