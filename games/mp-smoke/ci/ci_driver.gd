extends Node
## CI driver for the multiplayer check (scripts/ci/mp_check.py). Added by
## main.gd only when the command line has --ci-out=<dir>; excluded from the
## web export. The server runs the clock so every process acts on one timeline:
##   go        (all --ci-players joined) clients start their scripted moves
##   go+0.0-1.5 s  each client walks in its --ci-dir and bumps the counter 3 times
##   go+2.0 s  server freezes movement (stop)
##   go+3.0 s  server tells everyone to snapshot: each process writes
##             <ci-out>/state.json (+ screenshot.png on clients), then quits.
## So the snapshot is taken 1 s after the last change: the check asserts all
## views agree then (converged within 1 s).
## --ci-expect-reject: a client that should be refused writes rejected=true.
## --ci-hold: a client that joins, writes joined=true and stays (party-full check).
##   With --ci-hold-s=S it first walks its --ci-dir for S seconds; it rewrites
##   state.json ({"joined", "state"}) every 0.25 s while it stays (T-24d).
##   T-20d: the file also says {"online", "left", "net": Net.status()}, and
##   the client stays through a lost world, its reconnects and a give-up.
##   --ci-leave-after=S: S s after joining, Net.leave() (a deliberate leave).

const MOVE_SECONDS := 1.5
const STOP_AT := 2.0
const SNAPSHOT_AT := 3.0
const BUMPS := 3
const TIMEOUT := 30.0

var _out := ""
var _players_needed := 2
var _dir := Vector2.RIGHT
var _expect_reject := false
var _hold := false
var _go_at := -1.0
var _clock := 0.0
var _stopped_at_ms := -1
var _done := false
var _quitting := false
var _bumps_left := BUMPS
var _hold_s := 0.0
var _held_at := -1.0
var _walk_from := -1.0
var _next_write := 0.0
var _next_bump := 0.2
var _leave_after := -1.0
var _left := false


func _ready() -> void:
	var extra: Dictionary = Net.cli.extra
	_out = extra.get("ci-out", "")
	_players_needed = int(extra.get("ci-players", "2"))
	_expect_reject = extra.has("ci-expect-reject")
	_hold = extra.has("ci-hold")
	_hold_s = float(extra.get("ci-hold-s", "0"))
	_leave_after = float(extra.get("ci-leave-after", "-1"))
	_dir = {"right": Vector2.RIGHT, "left": Vector2.LEFT, "down": Vector2.DOWN, "up": Vector2.UP}.get(
		extra.get("ci-dir", "right"), Vector2.RIGHT)
	DirAccess.make_dir_recursive_absolute(_out)
	Net.connection_failed.connect(_on_failed)
	Net.connected.connect(_on_connected)
	print("ci_driver: out=%s players=%d" % [_out, _players_needed])


func _physics_process(delta: float) -> void:
	if _done:
		return
	_clock += delta
	if _clock > TIMEOUT and _held_at < 0.0:
		_write({"error": "timeout", "state": _main().state()})
		_quit(3)
		return
	if _held_at >= 0.0:
		_hold_tick()
	elif Net.mode() == "server":
		_server_tick()
	elif _go_at >= 0.0:
		_client_tick()


func _main() -> Node:
	return get_parent()


func _server_tick() -> void:
	if _go_at < 0.0:
		if Net.players().size() >= _players_needed and _main().player_count() >= _players_needed:
			_go_at = _clock
			print("ci_driver: go with players %s" % [Net.players()])
			ci_go.rpc()
		return
	var t := _clock - _go_at
	if t >= STOP_AT and _stopped_at_ms < 0:
		_stopped_at_ms = Time.get_ticks_msec()
		for p in get_tree().get_nodes_in_group(&"player"):
			p.frozen = true
	# The snapshot follows the stop by 1 s of wall time, not physics time, so
	# a slow runner cannot stretch the convergence window.
	if _stopped_at_ms >= 0 and Time.get_ticks_msec() - _stopped_at_ms >= int((SNAPSHOT_AT - STOP_AT) * 1000.0):
		ci_snapshot.rpc()
		var state: Dictionary = _main().state()
		state["stop_to_snapshot_ms"] = Time.get_ticks_msec() - _stopped_at_ms
		_write(state)
		# Give the snapshot RPC time to arrive, then close every connection
		# cleanly (clients quit when the server goes) before quitting.
		_done = true
		await get_tree().create_timer(1.0).timeout
		Net.leave()
		await get_tree().create_timer(0.5).timeout
		_quit(0)


func _hold_tick() -> void:
	var me := _main().get_node_or_null("Players/%d" % Net.my_id())
	if me != null:
		# T-15d: the walk is timed from the first frame this client's square
		# exists, not from the connect: on a slow runner the spawn can come most
		# of the walk later, and the square then barely moved.
		if _walk_from < 0.0:
			_walk_from = _clock
		me.input_override = _dir if _clock - _walk_from < _hold_s else Vector2.ZERO
	if _leave_after >= 0.0 and not _left and _clock - _held_at >= _leave_after:
		_left = true
		print("ci_driver: leaving on purpose")
		Net.leave()
	if _clock >= _next_write:
		_next_write = _clock + 0.25
		_write({"joined": true, "online": Net.is_online_client(), "left": _left, "net": Net.status(), "state": _main().state()})


func _client_tick() -> void:
	var me := _main().get_node_or_null("Players/%d" % Net.my_id())
	if me == null:
		return
	var t := _clock - _go_at
	me.input_override = _dir if t < MOVE_SECONDS else Vector2.ZERO
	if _bumps_left > 0 and t >= _next_bump:
		_bumps_left -= 1
		_next_bump += 0.2
		_main().counter.request_bump()


@rpc("authority", "call_remote", "reliable")
func ci_go() -> void:
	_go_at = _clock
	print("ci_driver: go (me %d)" % Net.my_id())


@rpc("authority", "call_remote", "reliable")
func ci_snapshot() -> void:
	if _done:
		return
	_done = true
	var state: Dictionary = _main().state()
	_write(state)
	# Let the frame with the final positions render before the screenshot.
	await RenderingServer.frame_post_draw
	if DisplayServer.get_name() != "headless":
		var image := get_viewport().get_texture().get_image()
		image.save_png(_out.path_join("screenshot.png"))
	# Wait for the server to close the connection (a clean goodbye on both
	# sides), but never longer than 5 s.
	get_tree().create_timer(5.0).timeout.connect(_quit.bind(0))
	Net.disconnected.connect(_quit.bind(0))


func _on_connected(_id: int) -> void:
	if _hold:
		if _held_at >= 0.0:
			return  # T-20d: back after a reconnect; still held
		_write({"joined": true})
		_held_at = _clock  # stay connected until the check kills this process
	elif _expect_reject:
		_write({"rejected": false})
		_quit(4)


func _on_failed(reason: String) -> void:
	if _hold and _held_at >= 0.0:
		return  # T-20d: joined once, then the world went down: stay on the message
	_write({"rejected": true, "reason": reason, "text": Net.failure_text(reason)})
	_quit(0 if _expect_reject else 5)


## T-97: through a .tmp file and a rename (as the kits' driver does), so a test
## that reads state.json every few ms never sees half a file. Hold mode
## rewrites it every 0.25 s, and a half-written read failed the gamehost
## reconnect and worlds identity tests on busy runners.
func _write(data: Dictionary) -> void:
	var path := _out.path_join("state.json")
	var f := FileAccess.open(path + ".tmp", FileAccess.WRITE)
	f.store_string(JSON.stringify(data, "  "))
	f.close()
	DirAccess.rename_absolute(path + ".tmp", path)


func _quit(code: int) -> void:
	_done = true
	if _quitting:
		return
	_quitting = true
	print("ci_driver: quit %d" % code)
	get_tree().quit(code)
