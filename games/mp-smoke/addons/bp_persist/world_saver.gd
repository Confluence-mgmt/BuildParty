extends Node
## Persist: saves and loads the world on the game server (T-24). Register as
## the autoload "Persist" (res://addons/bp_persist/world_saver.gd), after Net.
## It does nothing unless the server was started with a world folder:
##
##   godot --headless --path <game> -- --server ... \
##     --world-out=<dir>       write saves here (enables saving)
##     --world-load=<dir>      candidate saves, tried in name order (00.json
##                             first = newest); the first that loads wins
##     --autosave=<seconds>    autosave interval while players are in (default 30)
##     --game-version=<id>     build id or git tag recorded in every save
##
## The world is the first node in the group "bp_world_state" (the T-19
## WorldState node: get_state() / set_state(), optional STATE_VERSION and
## migrate_state()). Saves happen:
##   - every --autosave seconds while at least one player is in ("autosave"),
##   - when the last player leaves ("last-leave"),
##   - when the server is asked to stop: <out>/request containing "quit"
##     ("stop", then the process quits) or "save" ("request"), or a window
##     close request ("stop").
## Nothing is saved before the load step ran, so a slow start never
## overwrites a good save with an empty world.
## Each save is <out>/save-<unix ms>-<n>.json, written to a .tmp file and
## renamed, so a reader never sees half a file. After loading, the saver
## writes <out>/loaded.json: {ok, file, migrated_from, game_version,
## saved_at, skipped: [{file, error}], notice}. The app server
## (server/worlds) collects both. Docs: README.md next to this file.

const PersistLib := preload("persist.gd")
const DEFAULT_AUTOSAVE := 30.0
const REQUEST_POLL := 0.25
const GROUP := &"bp_world_state"

var out_dir := ""
var load_dir := ""
var autosave_seconds := DEFAULT_AUTOSAVE
var game_version := ""
## The last load report (see loaded.json above); {} before the load step.
var load_report: Dictionary = {}
## Saves written by this process (tests and logs).
var saves_written := 0

var _loaded := false
var _since_save := 0.0
var _since_poll := 0.0
var _warned := false
var _seq := 0
var _last_count := 0


func _ready() -> void:
	configure(_parse(OS.get_cmdline_user_args()))


## Set from a flags dictionary (keys: world-out, world-load, autosave,
## game-version). Tests call this directly.
func configure(flags: Dictionary) -> void:
	out_dir = str(flags.get("world-out", ""))
	load_dir = str(flags.get("world-load", ""))
	game_version = str(flags.get("game-version", ""))
	var a := str(flags.get("autosave", ""))
	autosave_seconds = maxf(float(a), 0.1) if a.is_valid_float() else DEFAULT_AUTOSAVE
	_loaded = false
	load_report = {}
	_since_save = 0.0
	_last_count = 0
	if not out_dir.is_empty():
		DirAccess.make_dir_recursive_absolute(out_dir)


func enabled() -> bool:
	return not out_dir.is_empty() or not load_dir.is_empty()


func world_state() -> Node:
	return get_tree().get_first_node_in_group(GROUP) if is_inside_tree() else null


func _process(delta: float) -> void:
	if not enabled():
		return
	# Last player gone (polled, so Net's signals stay the game's own).
	var count := _player_count()
	if _loaded and _last_count > 0 and count == 0:
		save(world_state(), "last-leave")
	_last_count = count
	if not _is_authority():
		return
	var ws := world_state()
	if ws == null:
		if not _warned:
			_warned = true
			print("persist: waiting for a node in group %s" % GROUP)
		return
	if not _loaded:
		load_world(ws)
		return
	if out_dir.is_empty():
		return
	_since_poll += delta
	if _since_poll >= REQUEST_POLL:
		_since_poll = 0.0
		_check_request(ws)
	if _player_count() > 0:
		_since_save += delta
		if _since_save >= autosave_seconds:
			save(ws, "autosave")


## Try each candidate in load_dir (name order) and restore the first that
## loads. Writes loaded.json. Returns the report.
func load_world(ws: Node) -> Dictionary:
	_loaded = true
	var report := {"ok": false, "file": "", "migrated_from": 0, "game_version": "",
		"saved_at": 0, "skipped": [], "notice": ""}
	for path in _candidates():
		var text := FileAccess.get_file_as_string(path)
		var r: Dictionary = PersistLib.restore(ws, text) if not text.is_empty() else {"ok": false, "error": "unreadable"}
		if r.ok:
			report.ok = true
			report.file = path.get_file()
			report.migrated_from = r.migrated_from
			report.game_version = r.game_version
			report.saved_at = r.saved_at
			break
		report.skipped.append({"file": path.get_file(), "error": r.error})
	report.notice = _notice(report)
	load_report = report
	if not report.notice.is_empty():
		print("persist: " + report.notice)
	if not out_dir.is_empty():
		_write_atomic(out_dir.path_join("loaded.json"), JSON.stringify(report))
	return report


## Write one save now. Returns the file path ("" when saving is off or not
## loaded yet).
func save(ws: Node, reason: String) -> String:
	if out_dir.is_empty() or not _loaded or ws == null:
		return ""
	_since_save = 0.0
	_seq += 1
	var env := PersistLib.snapshot(ws, game_version, reason)
	var path := out_dir.path_join("save-%d-%d.json" % [int(Time.get_unix_time_from_system() * 1000.0), _seq])
	if not _write_atomic(path, PersistLib.to_json(env)):
		push_error("persist: could not write " + path)
		return ""
	saves_written += 1
	print("persist: saved %s (%s)" % [path.get_file(), reason])
	return path


func _notification(what: int) -> void:
	if what == NOTIFICATION_WM_CLOSE_REQUEST and _loaded and _is_authority():
		save(world_state(), "stop")


func _check_request(ws: Node) -> void:
	var req := out_dir.path_join("request")
	if not FileAccess.file_exists(req):
		return
	var what := FileAccess.get_file_as_string(req).strip_edges()
	if what.is_empty():
		return  # the app server writes through a rename; empty = not ours yet, look again next poll
	DirAccess.remove_absolute(req)
	if what == "quit":
		save(ws, "stop")
		get_tree().quit(0)
	else:
		save(ws, "request")


func _candidates() -> Array[String]:
	var out: Array[String] = []
	if load_dir.is_empty() or not DirAccess.dir_exists_absolute(load_dir):
		return out
	var names := Array(DirAccess.get_files_at(load_dir)).filter(func(n): return n.ends_with(".json"))
	names.sort()
	for n in names:
		out.append(load_dir.path_join(n))
	return out


static func _notice(report: Dictionary) -> String:
	var skipped: Array = report.skipped
	if not report.ok:
		if skipped.is_empty():
			return ""
		return "No save could load (%s); started a new world." % skipped[0].error
	var parts: Array[String] = []
	if not skipped.is_empty():
		parts.append("The latest save could not load (%s), so the world continues from an older save (%s)."
			% [skipped[0].error, report.file])
	if int(report.migrated_from) > 0:
		parts.append("The save was upgraded from world state %d." % int(report.migrated_from))
	return " ".join(parts)


func _player_count() -> int:
	var net := _net()
	return net.players().size() if net != null else 0


func _is_authority() -> bool:
	var net := _net()
	return net != null and net.is_server()


func _net() -> Node:
	return get_node_or_null(^"/root/Net")


static func _write_atomic(path: String, text: String) -> bool:
	var tmp := path + ".tmp"
	var f := FileAccess.open(tmp, FileAccess.WRITE)
	if f == null:
		return false
	f.store_string(text)
	f.close()
	return DirAccess.rename_absolute(tmp, path) == OK


static func _parse(args: PackedStringArray) -> Dictionary:
	var out := {}
	for arg in args:
		if not arg.begins_with("--") or arg.find("=") < 0:
			continue
		var body := arg.substr(2)
		var eq := body.find("=")
		out[body.substr(0, eq)] = body.substr(eq + 1)
	return out
