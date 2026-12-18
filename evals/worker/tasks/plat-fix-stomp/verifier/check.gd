extends RefCounted
## Hidden verifier: stomping a critter kills it and costs no heart.


func run(v) -> void:
	await v.start()
	var p: Node2D = v.player()
	var critters: Array = v.named("critter_")
	v.expect("there is a player and a critter", p != null and critters.size() > 0)
	if p == null or critters.is_empty():
		return
	await v.seconds(0.4)
	var c: Node2D = critters[0]
	v.expect("the critter is alive at the start", c.get("dead") == false)
	p.global_position = c.global_position + Vector2(0, -110)
	p.velocity = Vector2.ZERO
	await v.seconds(1.5)
	v.expect("landing on it kills the critter", c.get("dead") == true)
	v.expect("the stomp costs no heart", int(p.get("hearts")) == 3, "hearts %d" % int(p.get("hearts")))
