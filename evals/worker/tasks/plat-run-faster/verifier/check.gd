extends RefCounted
## Hidden verifier: run speed about 1.5x on the platformer kit (base 200 px/s,
## so 160 px in 0.8 s; accept 200 to 340 px, 1.25x to 2.1x).


func run(v) -> void:
	await v.start()
	var p: Node2D = v.player()
	v.expect("there is a player", p != null)
	if p == null:
		return
	await v.seconds(0.6)
	var x0 := p.global_position.x
	v.press("move_right")
	await v.seconds(0.8)
	v.release("move_right")
	var dx := p.global_position.x - x0
	v.expect("0.8 s of running covers 200 to 340 px (about 1.5x the old 160)", dx >= 200.0 and dx <= 340.0, "ran %.0f px" % dx)
	await v.seconds(0.5)
	var y0 := p.global_position.y
	var top := y0
	v.press("jump")
	await v.seconds(0.1)
	v.release("jump")
	for i in 30:
		await v.frames(1)
		top = minf(top, p.global_position.y)
	v.expect("a jump still rises about 140 px", y0 - top > 110.0 and y0 - top < 180.0, "rose %.0f px" % (y0 - top))
