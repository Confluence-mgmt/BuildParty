extends RefCounted
## Hidden verifier: critters walk about 2x (base 55 px/s; accept 85 to 140
## px/s of walking, summed frame by frame so turning around still counts).

func _start(v) -> Node2D:
	await v.start()
	var gm: Node = v.node("/root/GameManager")
	if gm == null:
		v.expect("the GameManager autoload exists", false)
		return null
	gm.reset_game()  # what Start on the main menu does
	return await v.wait_player(5.0)


func run(v) -> void:
	var p: Node2D = await _start(v)
	v.expect("the level starts with a player", p != null)
	if p == null:
		return
	var critters: Array = v.in_group("enemy").filter(func(n: Node) -> bool: return n.get("dead") == false and n is CharacterBody2D)
	v.expect("the level has a critter", critters.size() > 0)
	if critters.is_empty():
		return
	var c: Node2D = critters[0]
	await v.seconds(0.5)
	var walked := 0.0
	var last := c.global_position.x
	for i in 30:
		await v.frames(1)
		walked += absf(c.global_position.x - last)
		last = c.global_position.x
	v.expect("a critter walks 85 to 140 px in a second (was 55)", walked >= 85.0 and walked <= 140.0, "%.0f px" % walked)
