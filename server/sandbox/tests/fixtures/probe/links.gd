extends SceneTree
## T-26c: leaves a link to a secret and a FIFO in a folder the app reads ($BP_PROBE_DIR).
func _init() -> void:
	var dir := OS.get_environment("BP_PROBE_DIR")
	DirAccess.open(dir).create_link("/etc/passwd", dir + "/save.json")
	OS.execute("mkfifo", [dir + "/pipe"])
	var f := FileAccess.open(dir + "/real.txt", FileAccess.WRITE)
	f.store_string("ok")
	f.close()
	quit()
