extends RefCounted
## Hidden verifier: the hero's saw kills an enemy that sits on its orbit.


func run(v) -> void:
	await v.start()
	var spawner: Node = v.node("Spawner")
	var p: Node2D = v.player()
	v.expect("there is a player and a spawner", p != null and spawner != null)
	if p == null or spawner == null:
		return
	spawner.set("auto_spawn", false)
	await v.seconds(0.5)
	var k0: int = int(p.get("kills"))
	# Held still on the saw's orbit (70 px), so every pass of the saw cuts it.
	var e: Node = spawner.spawn_enemy("enemy", p.global_position + Vector2(0, -70))
	e.set("speed", 0.0)
	await v.seconds(12.0)
	var k: int = int(p.get("kills")) - k0
	v.expect("the saw kills the enemy and the hero gets the kill", k >= 1, "%d kills" % k)
