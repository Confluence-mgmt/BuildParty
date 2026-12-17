extends Node
## CI driver for the kit convergence check (scripts/ci/kit_check.py). A kit
## world adds it only when the command line has --ci-out=<dir>; kits exclude
## addons/bp_kit/ci_driver.gd from the web export. Same timeline as
## mp-smoke's driver (T-18), driven by the server's clock:
##   go        (all --ci-players joined) clients start their scripted input
##   go+0.0-1.5 s  each client pushes its --ci-dir (Vector2 on the player's
##             `input_override`; "upright" = right plus up, a platformer jump)
##   go+2.0 s  server calls world.freeze(): players, enemies and pickups stop
##             (with --ci-late=N it first waits, up to LATE_WAIT s, until N
##             more players joined, so a slow late joiner is in the snapshot)
##   go+3.0 s  server tells everyone to snapshot: each process writes
##             <ci-out>/state.json (world.state()) and, when it renders,
##             screenshot.png, then quits. The server adds "spawns" (where
##             each player stood at go) so the check can see everyone moved.
## The world must have: player_count(), state() -> Dictionary, freeze(), and
## a "Players" child holding one node per peer id with `input_override`.

const MOVE_SECONDS := 1.5
const STOP_AT := 2.0
const SNAPSHOT_AT := 3.0
const LATE_WAIT := 20.0
const TIMEOUT := 45.0
const DIRS := {
	"right": Vector2.RIGHT, "left": Vector2.LEFT, "down": Vector2.DOWN, "up": Vector2.UP,
	"upright": Vector2(1, -1), "upleft": Vector2(-1, -1),
}

var _out := ""
var _players_needed := 2
var _late_expected := 0
var _dir := Vector2.RIGHT
var _go_at := -1.0
var _clock := 0.0
var _stopped_at_ms := -1
var _spawns := {}
var _done := false
var _quitting := false


func _ready() -> void:
	var extra: Dictionary = Net.cli.extra
	_out = extra.get("ci-out", "")
	_players_needed = int(extra.get("ci-players", "2"))
	_late_expected = int(extra.get("ci-late", "0"))
	_dir = DIRS.get(extra.get("ci-dir", "right"), Vector2.RIGHT)
	DirAccess.make_dir_recursive_absolute(_out)
	Net.connection_failed.connect(func(reason: String) -> void:
		_write({"error": "connection failed: " + reason})
		_quit(5))
	print("ci_driver: out=%s players=%d" % [_out, _players_needed])


func _physics_process(delta: float) -> void:
	if _done:
		return
	_clock += delta
	if _clock > TIMEOUT:
		_write({"error": "timeout", "state": _world().state()})
		_quit(3)
		return
	if Net.mode() == "server":
		_server_tick()
	elif _go_at >= 0.0:
		_client_tick()


func _world() -> Node:
	return get_parent()


func _server_tick() -> void:
	if _go_at < 0.0:
		if Net.players().size() >= _players_needed and _world().player_count() >= _players_needed:
			_go_at = _clock
			_spawns = _world().state().get("positions", {})
			print("ci_driver: go with players %s" % [Net.players()])
			ci_go.rpc()
		return
	var t := _clock - _go_at
	var everyone: bool = _world().player_count() >= _players_needed + _late_expected
	if t >= STOP_AT and _stopped_at_ms < 0 and (everyone or t >= STOP_AT + LATE_WAIT):
		_stopped_at_ms = Time.get_ticks_msec()
		_world().freeze()
	if _stopped_at_ms >= 0 and Time.get_ticks_msec() - _stopped_at_ms >= int((SNAPSHOT_AT - STOP_AT) * 1000.0):
		ci_snapshot.rpc()
		var state: Dictionary = _world().state()
		state["stop_to_snapshot_ms"] = Time.get_ticks_msec() - _stopped_at_ms
		state["spawns"] = _spawns
		_write(state)
		_done = true
		await get_tree().create_timer(1.0).timeout
		Net.leave()
		await get_tree().create_timer(0.5).timeout
		_quit(0)


func _client_tick() -> void:
	var me := _world().get_node_or_null("Players/%d" % Net.my_id())
	if me == null:
		return
	me.input_override = _dir if _clock - _go_at < MOVE_SECONDS else Vector2.ZERO


@rpc("authority", "call_remote", "reliable")
func ci_go() -> void:
	_go_at = _clock
	print("ci_driver: go (me %d)" % Net.my_id())


@rpc("authority", "call_remote", "reliable")
func ci_snapshot() -> void:
	if _done:
		return
	_done = true
	_write(_world().state())
	# Headless has no frames to draw (frame_post_draw never fires there).
	if DisplayServer.get_name() != "headless":
		await RenderingServer.frame_post_draw
		get_viewport().get_texture().get_image().save_png(_out.path_join("screenshot.png"))
	get_tree().create_timer(5.0).timeout.connect(_quit.bind(0))
	Net.disconnected.connect(_quit.bind(0))


func _write(data: Dictionary) -> void:
	var f := FileAccess.open(_out.path_join("state.json"), FileAccess.WRITE)
	f.store_string(JSON.stringify(data, "  "))
	f.close()


func _quit(code: int) -> void:
	_done = true
	if _quitting:
		return
	_quitting = true
	print("ci_driver: quit %d" % code)
	get_tree().quit(code)
