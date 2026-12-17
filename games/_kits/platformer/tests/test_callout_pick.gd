extends GutTest
## T-21: the call-out picker in this kit, offline. The same file is in every
## kit (2D kits use the point query, the 3D kit the camera ray): a pick
## finds the thing's bp_id, a call-out carries the id, files, world position
## and screen marker, and C, a click, or a long-press drive it.

const WORLD := preload("res://kit/world.tscn")

var world: Node
var callout


func before_each() -> void:
	world = add_child_autofree(WORLD.instantiate())
	if world.has_signal(&"ready_to_play") and not world.get(&"built"):
		await wait_for_signal(world.ready_to_play, 30)
	await wait_physics_frames(5)
	callout = world.get_node_or_null("Callout")


func after_each() -> void:
	Net.leave()


## Tagged nodes whose position is on screen, with that position.
func _on_screen() -> Array:
	var out := []
	for n in callout.tagged_nodes(world):
		var p = callout.screen_pos_of(n)
		if p != null and get_viewport().get_visible_rect().has_point(p):
			out.append([n, p])
	return out


## The first thing on screen that a pick at its position finds.
func _isolated() -> Node:
	for a in _on_screen():
		if callout.pick_at(a[1]).node == a[0]:
			return a[0]
	return null


func test_the_world_adds_the_picker() -> void:
	assert_not_null(callout, "kit/world.gd adds addons/bp_callout/callout.gd")
	assert_false(callout.active)


func test_a_pick_finds_the_bp_id() -> void:
	var n := _isolated()
	assert_not_null(n, "some tagged thing is on screen")
	var hit: Dictionary = callout.pick_at(callout.screen_pos_of(n))
	assert_eq(hit.bp_id, String(n.get_meta(&"bp_id")))
	assert_eq(hit.node, n)


func test_most_things_on_screen_pick_themselves() -> void:
	var shown := _on_screen()
	assert_gt(shown.size(), 2, "the kit shows tagged things")
	var hits := 0
	for a in shown:
		if callout.pick_at(a[1]).bp_id == String(a[0].get_meta(&"bp_id")):
			hits += 1
	# Far 3D things can hide behind nearer ones; 2D tiles never overlap.
	assert_true(hits * 3 >= shown.size() * 2, "%d of %d things pick themselves" % [hits, shown.size()])


func test_the_player_is_pickable() -> void:
	var me: Node = world.get_node("Players/1")
	var p = callout.screen_pos_of(me)
	assert_not_null(p, "your hero is on screen")
	var hit: Dictionary = callout.pick_at(p)
	assert_ne(hit.bp_id, "", "something tagged is under your hero")


func test_nothing_near_gives_no_id() -> void:
	var hit: Dictionary = callout.pick_at(Vector2(-5000, -5000))
	assert_eq(hit.bp_id, "")
	assert_null(hit.node)


func test_a_call_out_carries_id_files_position_and_marker() -> void:
	var n := _isolated()
	var p: Vector2 = callout.screen_pos_of(n)
	var got := []
	callout.picked.connect(func(m: Dictionary) -> void: got.append(m))
	var msg: Dictionary = callout.call_out_at(p)
	assert_eq(got.size(), 1)
	assert_eq(msg.type, "bp-callout")
	assert_eq(msg.objectId, String(n.get_meta(&"bp_id")))
	assert_true(String(msg.get("scene", msg.get("script", ""))).begins_with("res://"), "scene or script file: %s" % msg)
	assert_between(float(msg.marker.x), 0.0, 1.0)
	assert_between(float(msg.marker.y), 0.0, 1.0)
	assert_true(msg.pos.has("x") and msg.pos.has("z"))
	assert_false(msg.has("screenshot"), "headless: nothing drawn, no screenshot")
	assert_eq(callout.last, msg)


func test_hotkey_then_click_picks() -> void:
	var key := InputEventKey.new()
	key.pressed = true
	key.physical_keycode = KEY_C
	callout._unhandled_input(key)
	assert_true(callout.active, "C enters call-out mode")
	var n := _isolated()
	var click := InputEventMouseButton.new()
	click.pressed = true
	click.button_index = MOUSE_BUTTON_LEFT
	click.position = callout.screen_pos_of(n)
	callout._unhandled_input(click)
	assert_false(callout.active, "one pick, then back to playing")
	assert_eq(callout.last.objectId, String(n.get_meta(&"bp_id")))
	# A click outside call-out mode is the game's.
	callout.last = {}
	callout._unhandled_input(click)
	assert_eq(callout.last, {})


func test_long_press_then_tap_picks() -> void:
	var down := InputEventScreenTouch.new()
	down.pressed = true
	down.position = Vector2(20, 20)
	callout._unhandled_input(down)
	await wait_seconds(0.8)
	assert_true(callout.active, "a 0.6 s hold enters call-out mode")
	var up := InputEventScreenTouch.new()
	up.position = Vector2(20, 20)
	callout._unhandled_input(up)  # lifting the long-press finger is not a pick
	assert_true(callout.active)
	# Things move (drones, enemies): find the target at tap time.
	var n := _isolated()
	var p: Vector2 = callout.screen_pos_of(n)
	var tap := InputEventScreenTouch.new()
	tap.pressed = true
	tap.position = p
	callout._unhandled_input(tap)
	tap = tap.duplicate()
	tap.pressed = false
	callout._unhandled_input(tap)
	assert_false(callout.active)
	assert_eq(callout.last.objectId, String(n.get_meta(&"bp_id")))


func test_a_moving_finger_is_not_a_long_press() -> void:
	var down := InputEventScreenTouch.new()
	down.pressed = true
	down.position = Vector2(20, 20)
	callout._unhandled_input(down)
	var drag := InputEventScreenDrag.new()
	drag.position = Vector2(80, 20)
	callout._unhandled_input(drag)
	await wait_seconds(0.8)
	assert_false(callout.active, "dragging the stick never opens call-out mode")
