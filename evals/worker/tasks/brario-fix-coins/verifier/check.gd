extends RefCounted
## Hidden verifier: a grabbed coin counts (GameManager.coins and the HUD).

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
	var coins: Array = v.find_all(func(n: Node) -> bool: return n.get("collected") == false and n is Area2D)
	v.expect("the level has a coin", coins.size() > 0)
	if coins.is_empty():
		return
	await v.seconds(0.3)
	var gm: Node = v.node("/root/GameManager")
	var c0: int = int(gm.get("coins"))
	p.global_position = (coins[0] as Node2D).global_position
	p.velocity = Vector2.ZERO
	await v.seconds(0.6)
	var c1: int = int(gm.get("coins"))
	v.expect("one coin adds 1 to the coin count", c1 == c0 + 1, "coins %d -> %d" % [c0, c1])
	v.expect("the HUD shows the new total", v.number_in("^x\\s*(\\d+)$") == float(c1) or v.number_in("(?i)coins?\\D*(\\d+)") == float(c1), "texts: %s" % [v.texts()])
