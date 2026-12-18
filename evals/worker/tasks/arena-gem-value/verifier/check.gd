extends RefCounted
## Hidden verifier: a gem from a killed enemy gives 3 XP on the arena kit.


func run(v) -> void:
	await v.start()
	var spawner: Node = v.node("Spawner")
	var p: Node2D = v.player()
	v.expect("there is a player and a spawner", p != null and spawner != null)
	if p == null or spawner == null:
		return
	spawner.set("auto_spawn", false)
	await v.seconds(0.5)
	var xp0: int = int(p.get("xp"))
	var e: Node = spawner.spawn_enemy("enemy", p.global_position + Vector2(60, 0))
	await v.seconds(0.3)
	if is_instance_valid(e):
		e.take_damage(99999.0)
	await v.seconds(2.0)
	var gained: int = int(p.get("xp")) - xp0
	v.expect("the killed enemy's gem gives 3 XP", gained == 3, "gained %d XP" % gained)
