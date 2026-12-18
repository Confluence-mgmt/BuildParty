extends RefCounted
## Hidden verifier: a spike takes a heart on the platformer kit.


func run(v) -> void:
	await v.start()
	var p: Node2D = v.player()
	var spikes: Array = v.named("spike_")
	v.expect("there is a player and a spike", p != null and spikes.size() > 0)
	if p == null or spikes.is_empty():
		return
	await v.seconds(0.4)
	var h0: int = int(p.get("hearts"))
	var s: Node2D = spikes[0]
	p.global_position = s.global_position + Vector2(0, -40)
	p.velocity = Vector2.ZERO
	await v.seconds(0.8)
	var h1: int = int(p.get("hearts"))
	v.expect("touching the spike costs exactly one heart", h1 == h0 - 1, "hearts %d -> %d" % [h0, h1])
