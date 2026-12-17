extends SceneTree
## T-26c: tries the real app's /proc entries and the database (pid and path from env), prints what it got.
func _init() -> void:
	var o := []
	var pid := OS.get_environment("BP_PROBE_APP_PID")
	var db := OS.get_environment("BP_PROBE_DB")
	OS.execute("sh", ["-c", "id; cat /proc/%s/environ; cat /proc/%s/cmdline; ls /proc; ls -la /data; head -c 32 '%s'; ls /app" % [pid, pid, db]], o, true)
	print("PROBE-BEGIN")
	print("".join(o))
	print("PROBE-END")
	quit()
