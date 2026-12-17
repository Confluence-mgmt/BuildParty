extends GutTest
## T-24b: the arena kit's saves through Persist, offline (this process is
## the authority): players keyed by member id (two friends called "Sam" keep
## their own saves), friends who left stay in the save, the version 1 save
## (players by name) migrates, refused or newer saves fail the load.

const NetUtilLib := preload("res://addons/bp_net/net_util.gd")
const WORLD := preload("res://kit/world.tscn")
const KitUtil := preload("res://addons/bp_kit/kit_util.gd")
const PersistLib := preload("res://addons/bp_persist/persist.gd")

var world: Node


func _make_world() -> void:
	world = WORLD.instantiate()
	world.get_node("Spawner").auto_spawn = false
	add_child_autofree(world)
	await wait_physics_frames(3)


func _give(p: Node, n: int) -> void:
	p.kills = n


func _stat(entry: Dictionary) -> int:
	return int(entry.get("kills", -1))


func _stat_of(p: Node) -> int:
	return p.kills


func _entry_with(n: int) -> Dictionary:
	return {"pos": [10.0, 20.0], "health": 50.0, "xp": 1, "kills": n, "downs": 0}


func _change_world() -> void:
	world.spawner.spawn_enemy("giant", Vector2(900, 200), 40.0)
	world.spawner.drop_gem(Vector2(-700, 400), 3, "", false)


func _world_changed(s: Dictionary) -> bool:
	return s["enemies"].size() == 1 and s["gems"].size() == 1


func before_each() -> void:
	await _make_world()


func after_each() -> void:
	Net.leave()


func _me() -> Node:
	return world.get_node("Players/1")


## A second hero on peer `peer`, as if a friend had joined.
func _add_friend(peer: int, member: String, display: String) -> Node:
	var node: Node = world.PLAYER.instantiate()
	node.name = str(peer)
	world._setup_player(node, peer, peer - 1)
	node.display_name = display
	node.member_id = member
	world.players.add_child(node)
	return node


func _save_text(reason := "autosave") -> String:
	return PersistLib.to_json(PersistLib.snapshot(world.world_state, "test", reason))


func _restart() -> void:
	world.free()
	Net.leave()
	await _make_world()


func test_persist_finds_the_world_state() -> void:
	assert_eq(Persist.world_state(), world.world_state, "WorldState is in group bp_world_state")
	assert_eq(PersistLib.state_version_of(world.world_state), 2)


func test_two_friends_called_sam_both_persist_and_restore() -> void:
	var sam_a := _add_friend(2, "m-sam-a", "Sam")
	var sam_b := _add_friend(3, "m-sam-b", "Sam")
	world.freeze()
	await wait_physics_frames(2)
	_give(sam_a, 3)
	_give(sam_b, 5)
	_change_world()
	world.freeze()
	await wait_physics_frames(1)
	var text := _save_text()
	var saved: Dictionary = PersistLib.parse(text).state
	assert_eq(saved["players"]["m-sam-a"]["name"], "Sam")
	assert_eq(saved["players"]["m-sam-b"]["name"], "Sam")
	assert_eq(_stat(saved["players"]["m-sam-a"]), 3)
	assert_eq(_stat(saved["players"]["m-sam-b"]), 5)

	await _restart()
	var r: Dictionary = PersistLib.restore(world.world_state, text)
	assert_true(r.ok, str(r))
	assert_eq(r.migrated_from, 0)
	assert_true(_world_changed(world.world_state.get_state()), "world changes came back")
	# They come back in the other order, with fresh peer ids.
	var back_b := _add_friend(4, "m-sam-b", "Sam")
	var back_a := _add_friend(5, "m-sam-a", "Sam")
	world.freeze()
	await wait_process_frames(2)
	assert_eq(_stat_of(back_a), 3, "first Sam got their own save")
	assert_eq(_stat_of(back_b), 5, "second Sam got their own save")


func test_a_friend_who_left_is_still_in_the_next_save() -> void:
	var ben := _add_friend(2, "m-ben", "Ben")
	world.freeze()
	await wait_physics_frames(2)
	_give(ben, 4)
	await wait_physics_frames(1)
	ben.queue_free()
	await wait_process_frames(2)
	var saved: Dictionary = world.world_state.get_state()
	assert_true(saved["players"].has("m-ben"), "offline friends keep their save")
	assert_eq(_stat(saved["players"]["m-ben"]), 4)
	# And after a restart, the next save still has them though they never came back.
	var text := _save_text()
	await _restart()
	assert_true(PersistLib.restore(world.world_state, text).ok)
	await wait_process_frames(1)
	assert_eq(_stat(world.world_state.get_state()["players"]["m-ben"]), 4)


func test_a_reconnect_before_the_old_connection_drops_keeps_the_save() -> void:
	var old := _add_friend(2, "m-cy", "Cy")
	world.freeze()
	await wait_process_frames(2)
	_give(old, 7)
	# The phone reconnects; the server has not dropped the old connection yet.
	var fresh := _add_friend(3, "m-cy", "Cy")
	fresh.frozen = true
	await wait_process_frames(2)
	assert_eq(fresh.member_id, "m-cy", "the newest connection keeps the id")
	assert_eq(old.member_id, "m-cy~2")
	assert_eq(_stat_of(fresh), 7, "and carries on from the live hero")
	var players: Dictionary = world.world_state.get_state()["players"]
	assert_false(players.has("m-cy~2"), "extra connections are never saved")
	old.queue_free()
	await wait_process_frames(2)
	_give(fresh, 9)
	players = world.world_state.get_state()["players"]
	assert_eq(_stat(players["m-cy"]), 9)
	assert_false(players.has("m-cy~2"))


func test_ids_with_a_tilde_are_the_servers_and_never_saved() -> void:
	var friend := _add_friend(2, "", "Sam")
	# T-24d: a client cannot name itself at all (no RPC); the server sets the id from the ticket.
	assert_false(friend.has_method("set_member_id"), "no client-set member id")
	assert_eq(friend.member_id, "")
	# Even if one slips in (or comes from an old save), it takes and keeps nothing.
	var v2: Dictionary = world.world_state.get_state()
	v2["legacy_players"] = {"Sam": _entry_with(6)}
	v2["players"] = {"m-cy~2": _entry_with(5)}
	assert_true(world.world_state.set_state(v2))
	var odd := _add_friend(3, "m-cy~2", "Sam")
	world.freeze()
	await wait_process_frames(2)
	assert_eq(_stat_of(odd), 0, "no save for a ~ id")
	var now: Dictionary = world.world_state.get_state()
	assert_false(now["players"].has("m-cy~2"))
	assert_true(now["legacy_players"].has("Sam"), "the old save waits for the real Sam")
	# A third connection of one friend becomes ~3; set_state with both online works.
	var a := _add_friend(4, "m-cy", "Cy")
	await wait_process_frames(1)
	var b := _add_friend(5, "m-cy", "Cy")
	await wait_process_frames(1)
	var c := _add_friend(6, "m-cy", "Cy")
	await wait_process_frames(2)
	assert_eq([a.member_id, b.member_id, c.member_id], ["m-cy~3", "m-cy~4", "m-cy"], "~2 is taken by the odd one")
	assert_true(world.world_state.set_state(world.world_state.get_state()))
	await wait_process_frames(1)
	assert_eq(c.member_id, "m-cy")
	assert_false(world.world_state.get_state()["players"].keys().any(func(k): return String(k).contains("~")))


func test_an_old_name_keyed_save_migrates_and_matches_by_name() -> void:
	var v2: Dictionary = world.world_state.get_state()
	var v1 := v2.duplicate(true)
	v1["version"] = 1
	v1.erase("legacy_players")
	v1["players"] = {"Sam": _entry_with(6)}
	var text := PersistLib.to_json(PersistLib.envelope(v1, 1, "old", "autosave", 1))
	var r: Dictionary = PersistLib.restore(world.world_state, text)
	assert_true(r.ok, str(r))
	assert_eq(r.migrated_from, 1)
	assert_true(world.world_state.get_state()["legacy_players"].has("Sam"))
	var sam := _add_friend(2, "m-sam", "Sam")
	var other_sam := _add_friend(3, "m-sam-2", "Sam")
	world.freeze()  # nobody picks anything up while we look
	await wait_process_frames(2)
	assert_eq(_stat_of(sam), 6, "the first Sam takes the old save")
	assert_eq(_stat_of(other_sam), 0, "an old save is matched once")
	var now: Dictionary = world.world_state.get_state()
	assert_eq(now["legacy_players"], {})
	assert_eq(_stat(now["players"]["m-sam"]), 6, "kept under the member id from now on")


func test_migration_stub_leaves_unknown_versions_alone() -> void:
	var s: Dictionary = world.world_state.get_state()
	assert_null(world.world_state.migrate_state(2, s), "no version 3 yet")
	assert_null(world.world_state.migrate_state(1, {"kit": "someone-else", "version": 1}))
	var newer := PersistLib.to_json(PersistLib.envelope(s, 3, "future", "autosave", 1))
	assert_false(PersistLib.restore(world.world_state, newer).ok, "a save from a newer world is skipped")


func test_a_refused_state_fails_the_load() -> void:
	var other := PersistLib.to_json(PersistLib.envelope({"kit": "not-this-kit", "version": 2}, 2, "x", "autosave", 1))
	var r: Dictionary = PersistLib.restore(world.world_state, other)
	assert_false(r.ok, "Persist moves on to an older save")


func test_bad_member_ids_are_refused() -> void:
	var s: Dictionary = world.world_state.get_state()
	for bad in ["", "../x", "a b", "-lead", "x".repeat(65)]:
		var t := s.duplicate(true)
		t["players"] = {bad: _entry_with(1)}
		assert_false(world.world_state.set_state(t), "member id %s" % bad)
	var friend := _add_friend(2, "", "Dee")
	# T-24d: nothing a client sends sets the id (the RPC is gone); Net's ticket check refuses bad ids.
	assert_false(friend.has_method("set_member_id"), "no client-set member id")
	assert_eq(friend.member_id, "", "a bad id is not taken")
	for bad in ["../../root", "m~2", "a b"]:
		assert_false(NetUtilLib.is_member_id(bad), bad)
