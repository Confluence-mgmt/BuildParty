extends GutTest
## T-19: the shared kit helpers (games/_shared/kit, copied to addons/bp_kit).

const KitUtil := preload("res://addons/bp_kit/kit_util.gd")
const TouchControls := preload("res://addons/bp_kit/touch_controls.gd")


func after_each() -> void:
	for a in [&"move_left", &"move_right", &"jump"]:
		Input.action_release(a)


func test_tag_sets_name_and_bp_id() -> void:
	var n: Node = autofree(Node.new())
	KitUtil.tag(n, KitUtil.cell_id("coin", 3, 7))
	assert_eq(String(n.name), "coin_3_7")
	assert_eq(n.get_meta(&"bp_id"), "coin_3_7")


func test_clean_name() -> void:
	assert_eq(KitUtil.clean_name("  Ana  ", 0), "Ana")
	assert_eq(KitUtil.clean_name("", 2), "Player 3")
	assert_eq(KitUtil.clean_name("a\nb\tc", 0), "abc")
	assert_eq(KitUtil.clean_name("x".repeat(40), 0).length(), KitUtil.MAX_NAME)


func test_rounded_compares_within_a_step() -> void:
	var a := {"p": [1.04, 2.0], "q": Vector2(3.01, 4.0), "k": "s"}
	var b := {"p": [0.96, 2.1], "q": [2.99, 4.0], "k": "s"}
	assert_eq(KitUtil.rounded(a), KitUtil.rounded(b))


func test_array_to_vec_rejects_bad_values() -> void:
	assert_eq(KitUtil.array_to_vec2([NAN, 1], Vector2.ONE), Vector2.ONE)
	assert_eq(KitUtil.array_to_vec2("x", Vector2.ONE), Vector2.ONE)
	assert_eq(KitUtil.array_to_vec3([1, 2, 3]), Vector3(1, 2, 3))


func _touch(pad, pos: Vector2, pressed: bool, index := 0) -> void:
	var e := InputEventScreenTouch.new()
	e.position = pos
	e.pressed = pressed
	e.index = index
	pad._input(e)


func test_touch_stick_and_button_press_actions() -> void:
	var pad = add_child_autofree(TouchControls.new())
	pad.buttons = [{"action": "jump", "label": "Jump"}]
	await wait_process_frames(1)
	var c: Vector2 = pad.stick_center()
	_touch(pad, c + Vector2(60, 0), true, 0)
	assert_true(Input.is_action_pressed(&"move_right"), "stick right presses move_right")
	assert_false(Input.is_action_pressed(&"move_left"))
	_touch(pad, pad.button_center(0), true, 1)
	assert_true(Input.is_action_pressed(&"jump"), "second finger on the button")
	assert_true(Input.is_action_pressed(&"move_right"), "stick still held")
	_touch(pad, c, false, 0)
	_touch(pad, pad.button_center(0), false, 1)
	assert_false(Input.is_action_pressed(&"move_right"))
	assert_false(Input.is_action_pressed(&"jump"))


func test_plain_entry_checks_each_field_by_name() -> void:
	assert_true(KitUtil.is_plain_entry({"pos": [1, 2.5], "kind": "enemy", "health": 3.0, "dead": false}))
	assert_true(KitUtil.is_plain_entry({"pos": [1, 2], "coins": 3, "name": "Sam"}), "T-24b: a player's display name")
	for bad in [{"health": [1]}, {"kind": 5}, {5: "x"}, {"pos": [1]}, {"pos": [1, NAN]},
			{"collected": [true]}, {"label": "x"}, {"name": 5}, {"name": "x".repeat(65)}, {"xp": {}}, {"hp": INF}]:
		assert_false(KitUtil.is_plain_entry(bad), str(bad))
	assert_false(KitUtil.is_state_for({"kit": "arena", "version": 1.5}, "arena", 1))
	assert_true(KitUtil.is_state_for({"kit": "arena", "version": 1.0}, "arena", 1))
	for id in ["coin_5_7", "enemy_12", "Ana"]:
		assert_true(KitUtil.is_node_id(id), id)
	for id in ["", "..", "../Players/1", "/root", "%x", "a:b", ".hidden", "x".repeat(65)]:
		assert_false(KitUtil.is_node_id(id), id)


func test_player_sections_are_keyed_by_name_not_node() -> void:
	var players := {"Ana: the 50%": {"coins": 3}}
	assert_true(KitUtil.is_plain_section(players, false))
	assert_false(KitUtil.is_plain_section(players))


func test_player_sections_are_keyed_by_member_id() -> void:
	for id in ["m1", "a1B2-c_3", "dev-0123abcd", "x".repeat(64), "m-cy~2", "party:7.x"]:
		assert_true(KitUtil.is_member_id(id), id)
	for id in ["", "-x", "~2", "a b", "../x", "a/b", "%x", "Ana!", "x".repeat(65), "é"]:
		assert_false(KitUtil.is_member_id(id), id)
	assert_true(KitUtil.is_player_section({"m-ana": {"coins": 3, "name": "Ana"}}))
	assert_true(KitUtil.is_player_section(null))
	assert_false(KitUtil.is_player_section({"Ana: the 50%": {"coins": 3}}), "names are not member ids")
	assert_false(KitUtil.is_player_section({"m-ana": {"coins": "3"}}))
	assert_false(KitUtil.is_player_section([1]))
