extends RefCounted
## Hidden verifier: Two Crates (level 3). The player walks to (1,2) and pushes
## the crate from (2,2) to the blue plate at (5,2); the blue door at (8,3)
## must open. One more push moves the crate off and the player steps down: the door closes.


func run(v) -> void:
	var lm: Node = v.node("/root/LevelManager")
	if lm == null:
		v.expect("the LevelManager autoload exists", false)
		return
	lm.set("current_index", 2)
	lm.set("move_mode", 0)
	await v.start("res://game.tscn", 10)
	var level: Node = v.scene().get_node_or_null("Level")
	var door: Node = level.call("door_at", Vector2i(8, 3)) if level != null else null
	v.expect("the level has the blue door at (8,3)", door != null)
	if door == null:
		return
	v.expect("the door starts closed", door.get("is_open") == false)
	await v.tap("move_down")
	await v.seconds(0.15)
	for i in 3:
		await v.tap("move_right")
		await v.seconds(0.15)
	await v.seconds(0.5)
	var crate: Node = level.call("entity_at", Vector2i(5, 2))
	v.expect("the crate sits on the blue plate", crate != null and crate.get("kind") == "box")
	v.expect("the blue door is open", door.get("is_open") == true)
	# Push the crate off, then step the player off the plate too (a mover on it holds it).
	await v.tap("move_right")
	await v.seconds(0.15)
	await v.tap("move_down")
	await v.seconds(0.5)
	v.expect("with nothing on the plate the door closes", door.get("is_open") == false)
