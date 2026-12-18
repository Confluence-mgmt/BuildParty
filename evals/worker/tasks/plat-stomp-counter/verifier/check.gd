extends RefCounted
## Hidden verifier: a visible "Stomps: N" style count that goes up on a stomp.

const PATTERN := "(?i)stomp\\D*(\\d+)"


func run(v) -> void:
	await v.start()
	var p: Node2D = v.player()
	var critters: Array = v.named("critter_")
	v.expect("there is a player and a critter", p != null and critters.size() > 0)
	if p == null or critters.is_empty():
		return
	await v.seconds(0.5)
	var n0: float = v.number_in(PATTERN)
	v.expect("the screen shows a stomp count of 0 at the start", n0 == 0.0, "texts: %s" % [v.texts()])
	var c: Node2D = critters[0]
	p.global_position = c.global_position + Vector2(0, -110)
	p.velocity = Vector2.ZERO
	await v.seconds(1.5)
	v.expect("the critter was stomped", bool(c.get("dead")))
	var n1: float = v.number_in(PATTERN)
	v.expect("the shown stomp count is now 1", n1 == 1.0, "texts: %s" % [v.texts()])
