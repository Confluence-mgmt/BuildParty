extends RefCounted
## Hidden verifier: Shift sprint on the open-world kit. Walking is 9 m/s;
## sprinting must reach at least 12 m/s and walking must stay under 10.


func _speed(v, p: Node3D, s: float) -> float:
	var a := Vector2(p.global_position.x, p.global_position.z)
	await v.seconds(s)
	return Vector2(p.global_position.x, p.global_position.z).distance_to(a) / s


func run(v) -> void:
	await v.start()
	var p: Node3D = await v.wait_player()
	v.expect("there is a player", p != null)
	if p == null:
		return
	await v.seconds(1.5)
	v.press("move_up")
	await v.seconds(0.6)
	var walk: float = await _speed(v, p, 0.5)
	v.key(KEY_SHIFT, true)
	await v.seconds(0.6)
	var sprint: float = await _speed(v, p, 0.5)
	v.key(KEY_SHIFT, false)
	await v.seconds(0.6)
	var after: float = await _speed(v, p, 0.5)
	v.release("move_up")
	v.expect("walking stays about 9 m/s", walk > 6.0 and walk < 10.0, "%.1f m/s" % walk)
	v.expect("holding Shift reaches at least 12 m/s", sprint >= 12.0, "%.1f m/s" % sprint)
	v.expect("letting go of Shift walks again", after < 10.0, "%.1f m/s" % after)
