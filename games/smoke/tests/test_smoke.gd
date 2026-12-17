extends GutTest
## T-02 smoke tests: the scene loads and the sprite moves on input.

const MAIN := preload("res://main.tscn")


func _player() -> Node:
	var main: Node = add_child_autofree(MAIN.instantiate())
	return main.get_node("Player")


func test_main_scene_is_the_project_main_scene() -> void:
	assert_eq(ProjectSettings.get_setting("application/run/main_scene"), "res://main.tscn")


func test_main_scene_loads_with_player() -> void:
	var player = _player()
	assert_not_null(player)
	assert_not_null(player.get_node_or_null("Body"))


func test_player_drifts_without_input() -> void:
	var player = _player()
	var start: float = player.position.x
	player._process(0.5)
	assert_almost_eq(player.position.x - start, player.IDLE_SPEED * 0.5 + 1.0, 0.01)


func test_player_moves_faster_on_input() -> void:
	var player = _player()
	var start: float = player.position.x
	Input.action_press("move_right")
	player._process(0.5)
	Input.action_release("move_right")
	assert_almost_eq(player.position.x - start, player.SPEED * 0.5, 0.01)
