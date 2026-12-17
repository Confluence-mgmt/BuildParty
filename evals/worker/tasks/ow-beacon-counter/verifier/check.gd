extends RefCounted
## Hidden verifier: a visible "N/8" beacon count on the open-world kit.

const PATTERN := "(\\d+)\\s*/\\s*8\\b"


func run(v) -> void:
	await v.start()
	var p: Node3D = await v.wait_player()
	var beacons: Array = v.named("beacon_")
	v.expect("there is a player and 8 beacons", p != null and beacons.size() == 8, "%d beacons" % beacons.size())
	if p == null or beacons.is_empty():
		return
	await v.seconds(1.0)
	v.expect("the HUD shows 0/8 at the start", v.number_in(PATTERN) == 0.0, "texts: %s" % [v.texts()])
	var b: Node3D = beacons[3]
	p.global_position = b.global_position + Vector3(0, 0.5, 0)
	await v.seconds(1.0)
	var taken := 0
	for x in beacons:
		if bool(x.get("collected")):
			taken += 1
	v.expect("the beacon was taken", bool(b.get("collected")))
	v.expect("the HUD count matches the beacons taken", taken >= 1 and v.number_in(PATTERN) == float(taken), "%d taken, texts: %s" % [taken, v.texts()])
