extends RefCounted
## Hidden verifier: double jump on the platformer kit. One jump rises about
## 142 px (560^2 / 2 / 1100); a real double jump rises well past 190 px, and a
## third press must not add a third jump (rise stays under 330 px).


func _jump(v) -> void:
	v.press("jump")
	await v.seconds(0.1)
	v.release("jump")


func run(v) -> void:
	await v.start()
	var p: Node2D = v.player()
	v.expect("there is a player", p != null)
	if p == null:
		return
	await v.seconds(0.6)
	var y0 := p.global_position.y
	var top := y0
	await _jump(v)
	await v.seconds(0.2)
	await _jump(v)
	await v.seconds(0.15)
	await _jump(v)
	for i in 75:
		await v.frames(1)
		top = minf(top, p.global_position.y)
	var rise := y0 - top
	v.expect("a second jump in the air lifts the hero higher than one jump can", rise > 190.0, "rose %.0f px" % rise)
	v.expect("a third press in the air adds no third jump", rise < 330.0, "rose %.0f px" % rise)
	await v.seconds(1.0)
	v.expect("the hero lands again", absf(p.global_position.y - y0) < 4.0, "%.0f px from the start height" % (p.global_position.y - y0))
