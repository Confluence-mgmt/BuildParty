extends RefCounted
## Hidden verifier: Z undoes the last move on the grid puzzle (level 3, Two
## Crates: player (1,1), a crate at (2,2)). Down, then right pushes the crate
## to (3,2); Z must put the player on (1,2) and the crate on (2,2).


func run(v) -> void:
	var lm: Node = v.node("/root/LevelManager")
	if lm == null:
		v.expect("the LevelManager autoload exists", false)
		return
	lm.set("current_index", 2)
	lm.set("move_mode", 0)
	await v.start("res://game.tscn", 10)
	var level: Node = v.scene().get_node_or_null("Level")
	v.expect("the level and its player exist", level != null and level.get("player") != null)
	if level == null or level.get("player") == null:
		return
	var p: Node = level.get("player")
	await v.tap("move_down")
	await v.seconds(0.2)
	await v.tap("move_right")
	await v.seconds(0.3)
	var crate: Node = level.call("entity_at", Vector2i(3, 2))
	v.expect("the push moved the crate to (3,2)", crate != null and crate.get("kind") == "box", "player at %s" % [p.get("grid_pos")])
	await v.tap_key(KEY_Z)
	await v.seconds(0.3)
	v.expect("Z puts the player back on (1,2)", p.get("grid_pos") == Vector2i(1, 2), "player at %s" % [p.get("grid_pos")])
	var back: Node = level.call("entity_at", Vector2i(2, 2))
	v.expect("Z puts the crate back on (2,2)", back != null and back == crate, "at (2,2): %s" % [back])
	v.expect("nothing is left on (3,2)", level.call("entity_at", Vector2i(3, 2)) == null)
