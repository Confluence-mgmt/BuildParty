extends SceneTree
## T-26c: a memory hog (run with --script): 32 MB more every 20 ms, every page touched.
func _init() -> void:
	var keep := []
	for i in 400:
		var b := PackedByteArray()
		b.resize(32 * 1024 * 1024)
		b.fill(i % 251)
		keep.append(b)
		OS.delay_msec(20)
	quit()
