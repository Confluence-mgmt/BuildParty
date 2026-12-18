extends RefCounted
## Hidden verifier: a new game has 5 lives and the HUD shows 5 hearts.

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
	await v.seconds(0.3)
	var gm: Node = v.node("/root/GameManager")
	v.expect("a new game has 5 lives", int(gm.get("lives")) == 5, "lives %d" % int(gm.get("lives")))
	var hearts: Array = v.find_all(func(n: Node) -> bool: return n.name == "Hearts" and n is Container)
	var shown := 0
	if hearts.size() > 0:
		for c in hearts[0].get_children():
			if c is CanvasItem and (c as CanvasItem).visible:
				shown += 1
	v.expect("the HUD shows 5 hearts", shown == 5, "%d hearts shown" % shown)
