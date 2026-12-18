extends RefCounted
## Hidden verifier: Shift dash on the platformer kit. Running covers 60 px in
## 0.3 s; with a dash it must cover more than 120 px, and 0.6 s later the
## speed is back to a run (at most 260 px/s).


func run(v) -> void:
	await v.start()
	var p: Node2D = v.player()
	v.expect("there is a player", p != null)
	if p == null:
		return
	await v.seconds(0.6)
	v.press("move_right")
	await v.seconds(0.2)
	var x0 := p.global_position.x
	await v.tap_key(KEY_SHIFT, 0.1)
	await v.seconds(0.2)
	var dx := p.global_position.x - x0
	v.expect("a dash covers more than 120 px in 0.3 s (running alone: 60)", dx > 120.0, "moved %.0f px" % dx)
	await v.seconds(0.6)
	var x1 := p.global_position.x
	await v.seconds(0.2)
	var speed := (p.global_position.x - x1) / 0.2
	v.release("move_right")
	v.expect("after the dash the hero runs at normal speed again", speed > 120.0 and speed < 260.0, "%.0f px/s" % speed)
