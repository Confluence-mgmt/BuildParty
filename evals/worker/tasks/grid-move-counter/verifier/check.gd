extends RefCounted
## Hidden verifier: a visible move count on the grid puzzle (level 1, Warmup:
## player at (2,2), walls around; up, down, left = 3 moves, then a bump into
## the left wall = no move).

const PATTERN := "(?i)moves?\\D*(\\d+)"


func run(v) -> void:
	var lm: Node = v.node("/root/LevelManager")
	v.expect("the LevelManager autoload exists", lm != null)
	if lm == null:
		return
	lm.set("current_index", 0)
	lm.set("move_mode", 0)
	await v.start("res://game.tscn", 10)
	v.expect("the move count shows 0 at the start", v.number_in(PATTERN) == 0.0, "texts: %s" % [v.texts()])
	for a in ["move_up", "move_down", "move_left"]:
		await v.tap(a)
		await v.seconds(0.2)
	v.expect("three steps show 3", v.number_in(PATTERN) == 3.0, "texts: %s" % [v.texts()])
	await v.tap("move_left")
	await v.seconds(0.2)
	v.expect("bumping the wall keeps it at 3", v.number_in(PATTERN) == 3.0, "texts: %s" % [v.texts()])
