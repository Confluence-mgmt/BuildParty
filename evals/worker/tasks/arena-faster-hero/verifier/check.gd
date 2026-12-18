extends RefCounted
## Hidden verifier: hero walk speed about 1.5x on the arena kit (base 160 px/s;
## accept 210 to 330 px in 1 s). The spawner is off so nothing blocks the walk.


func run(v) -> void:
	await v.start()
	var spawner: Node = v.node("Spawner")
	if spawner != null:
		spawner.set("auto_spawn", false)
	var p: Node2D = v.player()
	v.expect("there is a player", p != null)
	if p == null:
		return
	await v.seconds(0.5)
	var y0 := p.global_position.y
	v.press("move_up")
	await v.seconds(1.0)
	v.release("move_up")
	var d := y0 - p.global_position.y
	v.expect("one second of walking covers 210 to 330 px (was 160)", d >= 210.0 and d <= 330.0, "walked %.0f px" % d)
