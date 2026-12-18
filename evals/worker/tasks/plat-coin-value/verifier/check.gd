extends RefCounted
## Hidden verifier: one coin is worth 2 on the platformer kit.


func run(v) -> void:
	await v.start()
	var p: Node2D = v.player()
	var coins: Array = v.named("coin_")
	v.expect("there is a player and a coin", p != null and coins.size() > 0, "%d coins" % coins.size())
	if p == null or coins.is_empty():
		return
	await v.seconds(0.3)
	var before: int = int(p.get("coins"))
	var coin: Node2D = coins[0]
	p.global_position = coin.global_position
	p.velocity = Vector2.ZERO
	await v.seconds(0.6)
	var gained: int = int(p.get("coins")) - before
	v.expect("one coin adds 2 to the hero's coins", gained == 2, "gained %d" % gained)
	v.expect("the coin is used up", bool(coin.get("collected")), "collected=%s" % coin.get("collected"))
