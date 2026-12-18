extends RefCounted
## Hidden verifier: Space dash on the arena kit. Walking covers 48 px in
## 0.3 s; a dash must cover more than 110 px, and 0.8 s later the hero walks
## at about the normal 160 px/s again.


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
	v.press("move_up")
	await v.seconds(0.2)
	var y0 := p.global_position.y
	await v.tap_key(KEY_SPACE, 0.1)
	await v.seconds(0.2)
	var d := y0 - p.global_position.y
	v.expect("a dash covers more than 110 px in 0.3 s (walking: 48)", d > 110.0, "moved %.0f px" % d)
	await v.seconds(0.8)
	var y1 := p.global_position.y
	await v.seconds(0.3)
	var speed := (y1 - p.global_position.y) / 0.3
	v.release("move_up")
	v.expect("after the dash the hero walks at normal speed", speed > 100.0 and speed < 230.0, "%.0f px/s" % speed)
