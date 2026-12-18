extends RefCounted
## Hidden verifier: jump height about 2x on the open-world kit (base rise
## 9^2 / 2 / 28 = 1.45 m; accept 2.4 to 4.5 m).


func run(v) -> void:
	await v.start()
	var p: Node3D = await v.wait_player()
	v.expect("there is a player", p != null)
	if p == null:
		return
	await v.seconds(1.5)
	var y0 := p.global_position.y
	var top := y0
	v.press("jump")
	await v.seconds(0.1)
	v.release("jump")
	for i in 60:
		await v.frames(1)
		top = maxf(top, p.global_position.y)
	var rise := top - y0
	v.expect("a jump rises 2.4 to 4.5 m (was 1.45 m)", rise >= 2.4 and rise <= 4.5, "rose %.2f m" % rise)
	await v.seconds(1.0)
	v.expect("the explorer lands again", absf(p.global_position.y - y0) < 0.3, "%.2f m from the start height" % (p.global_position.y - y0))
