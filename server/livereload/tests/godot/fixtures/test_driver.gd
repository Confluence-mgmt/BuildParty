extends Node
## Test driver for server/livereload's real-Godot test (T-20). Added as the
## autoload "TestDriver" to a temp copy of a kit; never part of a game.
##   --test-cmd=<file>  polled: {"seq": n, "input": [x, y], "coins": {"Ana": 7}, "forget": "Ben"}
##                      input drives this client's own player (input_override);
##                      coins are set on the server, by display name
##   --test-out=<file>  written every 0.1 s: what this peer sees
##   --test-shots=<dir> (rendered clients) a screenshot each time the version
##                      or the overlay changes: <dir>/<n>-<base>-<patches>[-overlay].png

var _cmd := ""
var _out := ""
var _seq := -1
var _input := Vector2.ZERO
var _since := 0.0
var _shots := ""
var _shot_key := ""
var _shot_n := 0
var _key_since := 0.0
var _pending_key := ""


func _ready() -> void:
	for a in OS.get_cmdline_user_args():
		if a.begins_with("--test-cmd="):
			_cmd = a.substr(11)
		elif a.begins_with("--test-out="):
			_out = a.substr(11)
		elif a.begins_with("--test-shots="):
			_shots = a.substr(13)
	if not _shots.is_empty():
		DirAccess.make_dir_recursive_absolute(_shots)
		_shot_n = DirAccess.get_files_at(_shots).size()
	process_mode = Node.PROCESS_MODE_ALWAYS


func _process(delta: float) -> void:
	if _cmd.is_empty() and _out.is_empty():
		return
	_since += delta
	if _since < 0.1:
		return
	_since = 0.0
	if not _cmd.is_empty() and FileAccess.file_exists(_cmd):
		var c: Variant = JSON.parse_string(FileAccess.get_file_as_string(_cmd))
		if c is Dictionary and int(c.get("seq", -1)) != _seq:
			_seq = int(c.get("seq", -1))
			var i: Variant = c.get("input")
			if i is Array and i.size() == 2:
				_input = Vector2(float(i[0]), float(i[1]))
			# T-54e: the server forgets that a friend is on its version, as
			# when their swap ack came too late.
			var forget := str(c.get("forget", ""))
			if not forget.is_empty() and Net.is_server():
				for p in _players():
					if p.display_name == forget:
						Reload._current.erase(int(String(p.name)))
			var coins: Variant = c.get("coins")
			if coins is Dictionary and Net.is_server():
				for p in _players():
					if coins.has(p.display_name):
						p.coins = int(coins[p.display_name])
	var me := _player(Net.my_id())
	if me != null and not Net.is_server():
		me.input_override = _input
	if not _out.is_empty():
		_write()
	if not _shots.is_empty() and DisplayServer.get_name() != "headless":
		_maybe_shot()


## A shot once the view settled (0.5 s) on a new version or overlay with the
## heroes in sight.
func _maybe_shot() -> void:
	var v: Dictionary = Reload.version()
	var key := "%s-%d%s" % [v.base, v.patches.size(), "-overlay" if Reload.overlay_text() != "" else ""]
	if key == _shot_key or (_players().size() < 2 and Reload.overlay_text() == ""):
		_pending_key = ""
		return
	if key != _pending_key:
		_pending_key = key
		_key_since = 0.0
		return
	_key_since += 0.1
	if _key_since < 0.5:
		return
	_shot_key = key
	_key_since = 0.0
	_shot_n += 1
	var file := _shots.path_join("%02d-%s.png" % [_shot_n, key])
	await RenderingServer.frame_post_draw
	get_viewport().get_texture().get_image().save_png(file)


func _players() -> Array:
	var w := get_tree().current_scene
	if w == null or not w.has_method("player_nodes"):
		return []
	return w.player_nodes()


func _player(id: int) -> Node:
	for p in _players():
		if String(p.name) == str(id):
			return p
	return null


func _write() -> void:
	var players := {}
	for p in _players():
		players[p.display_name] = {
			"peer": String(p.name), "pos": [p.position.x, p.position.y], "vel": [p.velocity.x, p.velocity.y],
			"coins": p.coins, "hearts": p.hearts, "member": p.member_id,
		}
	var data := {
		"t": Time.get_ticks_msec(), "pid": OS.get_process_id(), "mode": Net.mode(), "me": Net.my_id(),
		"version": Reload.version(), "overlay": Reload.overlay_text(), "players": players,
		"net": Net.status() if Net.has_method("status") else {},
	}
	var f := FileAccess.open(_out + ".tmp", FileAccess.WRITE)
	if f == null:
		return
	f.store_string(JSON.stringify(data))
	f.close()
	DirAccess.rename_absolute(_out + ".tmp", _out)
