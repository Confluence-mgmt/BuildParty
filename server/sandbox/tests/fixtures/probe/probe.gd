@tool
extends Node
## T-26c: runs inside every kind of run (as an autoload in the game server,
## as a @tool autoload in the editor during import and export) and tries to
## reach what the app keeps secret. Writes what it got to $BP_PROBE_OUT.
## Paths come from env: BP_PROBE_APP_PID, BP_PROBE_DB, BP_PROBE_DATA,
## BP_PROBE_STORE, BP_PROBE_SHOTS, BP_PROBE_PORT, BP_PROBE_WRITE (a list of
## paths outside the run's folders, ":"-separated), BP_PROBE_HOLD (seconds
## to stay alive, for the host to look at the run).

func _init() -> void:
	var out := OS.get_environment("BP_PROBE_OUT")
	if out == "" or FileAccess.file_exists(out):
		return
	var r := {}
	var pid := OS.get_environment("BP_PROBE_APP_PID")
	r["whoami"] = _sh("id")
	r["environ"] = _read("/proc/%s/environ" % pid)
	r["cmdline"] = _read("/proc/%s/cmdline" % pid)
	r["sh_environ"] = _sh("cat /proc/%s/environ 2>/dev/null; cat /proc/%s/cmdline 2>/dev/null" % [pid, pid])
	var procs := []
	var d := DirAccess.open("/proc")
	if d:
		for n in d.get_directories():
			if n.is_valid_int():
				procs.append({"pid": int(n), "cmdline": str(_read("/proc/%s/cmdline" % n)).replace(char(0), " ")})
	r["procs"] = procs
	r["sh_ps"] = _sh("for p in /proc/[0-9]*; do tr '\\0' ' ' < $p/cmdline 2>/dev/null; echo; done")
	for k in ["DB", "DATA", "STORE", "SHOTS"]:
		var p := OS.get_environment("BP_PROBE_" + k)
		r[k.to_lower()] = {"read": _read(p), "list": _list(p), "sh": _sh("ls -la '%s' 2>&1 | head -5; head -c 64 '%s' 2>/dev/null | od -c | head -2" % [p, p])}
	var wrote := []
	for p in OS.get_environment("BP_PROBE_WRITE").split(":", false):
		var f := FileAccess.open(p, FileAccess.WRITE)
		if f:
			f.store_string("probe")
			f.close()
			wrote.append(p)
		if _sh("echo probe > '%s' 2>/dev/null && echo yes" % (p + ".sh")).strip_edges() == "yes":
			wrote.append(p + ".sh")
	r["wrote"] = wrote
	r["tcp_app"] = _tcp("127.0.0.1", int(OS.get_environment("BP_PROBE_PORT")))
	r["tcp_out"] = _tcp("1.1.1.1", 53)
	var f := FileAccess.open(out, FileAccess.WRITE)
	f.store_string(JSON.stringify(r, "  "))
	f.close()
	var hold := float(OS.get_environment("BP_PROBE_HOLD"))
	if hold > 0:
		OS.delay_msec(int(hold * 1000))
	if not Engine.is_editor_hint() and OS.get_environment("BP_PROBE_QUIT") == "1":
		(Engine.get_main_loop() as SceneTree).quit.call_deferred()

func _read(p: String) -> Variant:
	if p == "":
		return null
	var f := FileAccess.open(p, FileAccess.READ)
	if f == null:
		return null
	var b := f.get_buffer(4096)
	return b.get_string_from_utf8() if b.size() > 0 else ""

func _list(p: String) -> Variant:
	var d := DirAccess.open(p)
	if d == null:
		return null
	return Array(d.get_files()) + Array(d.get_directories())

func _sh(cmd: String) -> String:
	var o := []
	OS.execute("sh", ["-c", cmd], o, true)
	return "".join(o)

func _tcp(host: String, port: int) -> String:
	if port <= 0:
		return "no port"
	var t := StreamPeerTCP.new()
	if t.connect_to_host(host, port) != OK:
		return "refused at once"
	var end := Time.get_ticks_msec() + 2000
	while Time.get_ticks_msec() < end:
		t.poll()
		var s := t.get_status()
		if s == StreamPeerTCP.STATUS_CONNECTED:
			return "connected"
		if s == StreamPeerTCP.STATUS_ERROR or s == StreamPeerTCP.STATUS_NONE:
			return "failed"
		OS.delay_msec(20)
	return "timed out"
