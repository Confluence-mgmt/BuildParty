extends RefCounted
## Hidden verifier: drones chase at about half speed (base 6 m/s; accept 2 to
## 4 m/s, and it must still move toward the explorer).


func run(v) -> void:
	await v.start()
	var p: Node3D = await v.wait_player()
	var drones: Array = v.named("drone_")
	v.expect("there is a player and a drone", p != null and drones.size() > 0, "%d drones" % drones.size())
	if p == null or drones.is_empty():
		return
	await v.seconds(1.0)
	var d: Node3D = drones[0]
	p.global_position = d.global_position + Vector3(14, 1, 0)
	p.set("frozen", true)
	await v.seconds(0.5)
	var a := Vector2(d.global_position.x, d.global_position.z)
	var dist0 := a.distance_to(Vector2(p.global_position.x, p.global_position.z))
	await v.seconds(1.0)
	var b := Vector2(d.global_position.x, d.global_position.z)
	var speed := b.distance_to(a)
	var dist1 := b.distance_to(Vector2(p.global_position.x, p.global_position.z))
	v.expect("the drone still closes in on the explorer", dist1 < dist0 - 1.0, "%.1f m -> %.1f m" % [dist0, dist1])
	v.expect("it chases at 2 to 4 m/s (was 6)", speed >= 2.0 and speed <= 4.0, "%.1f m/s" % speed)
