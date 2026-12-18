extends RefCounted
## Hidden verifier: The Chase (level 5). Six player moves (right/left on the
## top row, far from the enemy) must give exactly 2 enemy steps (was 3).


func run(v) -> void:
	var lm: Node = v.node("/root/LevelManager")
	if lm == null:
		v.expect("the LevelManager autoload exists", false)
		return
	lm.set("current_index", 4)
	lm.set("move_mode", 0)
	await v.start("res://game.tscn", 10)
	var enemies: Array = v.find_all(func(n: Node) -> bool: return n.get("kind") == "enemy" and n.get("grid_pos") != null)
	v.expect("The Chase has its enemy", enemies.size() == 1, "%d enemies" % enemies.size())
	if enemies.size() != 1:
		return
	var e: Node = enemies[0]
	var steps := 0
	var last: Vector2i = e.get("grid_pos")
	for a in ["move_right", "move_left", "move_right", "move_left", "move_right", "move_left"]:
		await v.tap(a)
		await v.seconds(0.15)
		if e.get("grid_pos") != last:
			steps += 1
			last = e.get("grid_pos")
	v.expect("six moves give two enemy steps (was three)", steps == 2, "%d steps" % steps)
