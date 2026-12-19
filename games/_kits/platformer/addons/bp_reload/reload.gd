extends Node
## Reload: hot reload for a running BuildParty world (T-20, decision 0020).
## Register as the autoload "Reload" (res://addons/bp_reload/reload.gd), after
## Net. It does nothing until it is told to:
##
## Game server (started by server/gamehost with server/livereload's hook):
##   godot --headless --path <game> -- --server ... \
##     --reload-dir=<dir>         control folder: <dir>/request.json in,
##                                <dir>/result-<seq>.json and status.json out
##     --reload-base=<id>         the version this build is (default "base")
##     --reload-restore=<file>    world state to put back once the world is up
##                                (the restart path's snapshot)
##     --reload-patches=<file>    patches already live on this base, loaded
##                                before the world starts (a crash restart)
## Client (any): --reload-base=<id>, --reload-http=<origin> (base for relative
## patch URLs on desktop; the web page uses its own origin), --reload-bases=<dir>
## (desktop only: <dir>/<base>/ holds each full build, for the restart path),
## --reload-status=<file> (writes what this peer sees, for tests).
##
## Live patch (scenes, scripts that are not autoloads, resources), all over
## the game's one ordered WebSocket:
##   1. server -> clients  _prepare(patch): download the .pck, check its SHA-256
##   2. clients -> server  _prepared(id, ok)        (server waits READY_TIMEOUT)
##   3. server: get_state(), load_resource_pack(replace_files = true), reload
##      the changed scripts in place, test-instance the main scene. Any error:
##      load the undo pack (the previous files), reload again, _cancel(id) to
##      clients, report the error: the world never changed.
##   4. server frees the world (despawns go out), sends _swap(id), adds a new
##      instance of the main scene (spawns go out after) and calls set_state().
##   5. clients on _swap: load the pack, reload, re-instance the main scene in
##      the same frame, then _swapped(id, ok). A client that fails reconnects.
## Restart path (autoloads, project.godot): request "restart" snapshots the
## world to a file and sends _restarting(base); the host starts the new build
## with --reload-restore. Clients show "world updating..." and re-instance the
## main scene (which joins again) every RECONNECT_EVERY s until they are back.
## Version tracking: on connect each client sends _hello(base, patches); the
## server answers _version(base, patches with URLs). A client behind on
## patches downloads the missing ones, leaves, applies them and joins again; a
## client on another base restarts (desktop, --reload-bases) or reloads the page.
##
## The main scene must (re)connect in _ready when Net.mode() is "none" and keep
## the connection otherwise (kits: addons/bp_kit/kit_boot.gd). World state is
## the node in group "bp_world_state", else <main scene>/WorldState
## (get_state() and set_state(state) -> bool). Docs: README.md next to this file.

## The world was re-instanced on a new version (any side).
signal reloaded(version: Dictionary)

const READY_TIMEOUT := 5.0
const SWAP_ACK_TIMEOUT := 10.0
const RECONNECT_EVERY := 0.5
const REQUEST_POLL := 0.1
const STATUS_EVERY := 0.25
const MAX_CATCH_UPS := 3
const OVERLAY_TEXT := "world updating..."
const NEW_VERSION_TEXT := "a new version of this game is out: restart it to keep playing"
const WORLD_GROUP := &"bp_world_state"

var base := "base"
## Applied patches in order: [{id, url, sha256, files}]
var patches: Array = []
var control_dir := ""
var status_file := ""
var http_base := ""
var bases_dir := ""

# server
var _seq_done := -1
var _since_poll := 0.0
var _busy := false
var _current := {}  # peer id -> true when its _hello matched our version
var _ready_peers := {}
var _swapped_peers := {}
var _pending_restore := ""
## Peers that joined on an older version: they leave to catch up and come
## back, so their player's state is carried over to their next join.
var _catching_up := {}
## Server: players (by name, from the world state) the last restore or swap
## put back that are not in the world yet. WorldState.set_state replaces its
## waiting list, so every later set_state passes all of them again.
var _carry := {}
## Server: the patch in flight and the peers asked to take it (acks for
## anything else are ignored).
var _inflight := ""
var _withdrawn := {}  # res:// path -> true: added by a patch that was undone (still mapped, never used)
var _asked: Array[int] = []
var _state_restored := true
var _restore_wait := 0.0
# client
var _catching := false  # a catch-up is running: patch RPCs wait for it
var _reload_seen := false  # the server answered _hello: it runs Reload
var _lost_tries := 0
const MAX_LOST_TRIES := 120  # 60 s of reconnect tries after a lost server
var _prepared := {}  # patch id -> local .pck path
var _awaiting_restart := false
## T-20d: the world runs a build this client has no copy of (it keeps reconnecting a while).
var _other_base := false
var _reconnect_in := -1.0
var _catch_ups := 0
var _since_status := 0.0
var _overlay: CanvasLayer
var _overlay_text := ""
var _last_prepare_info := {}  # patch id -> public info, from _prepare


## T-20b: a restarted server maps its live patches here, when the autoload is
## made: Godot loads the main scene before any autoload's _ready runs, so
## patches mapped in _ready came too late for the scripts the world uses.
func _init() -> void:
	var flags := _parse(OS.get_cmdline_user_args())
	var b := str(flags.get("reload-base", ""))
	if not b.is_empty():
		base = b
	var applied := str(flags.get("reload-patches", ""))
	if not applied.is_empty():
		_load_applied(applied)


func _ready() -> void:
	var flags := _parse(OS.get_cmdline_user_args())
	control_dir = str(flags.get("reload-dir", ""))
	status_file = str(flags.get("reload-status", ""))
	http_base = str(flags.get("reload-http", ""))
	bases_dir = str(flags.get("reload-bases", ""))
	_pending_restore = str(flags.get("reload-restore", ""))
	var b := str(flags.get("reload-base", ""))
	if OS.has_feature("web") and b.is_empty():
		b = _page_param("base")
	if not b.is_empty():
		base = b
	if not control_dir.is_empty():
		DirAccess.make_dir_recursive_absolute(control_dir)
		if status_file.is_empty():
			status_file = control_dir.path_join("status.json")
		# A crash restart reuses the folder: requests already there are done.
		var old: Variant = JSON.parse_string(FileAccess.get_file_as_string(control_dir.path_join("request.json"))) \
			if FileAccess.file_exists(control_dir.path_join("request.json")) else null
		if old is Dictionary:
			_seq_done = int(old.get("seq", -1))
	process_mode = Node.PROCESS_MODE_ALWAYS
	Net.connected.connect(_on_connected)
	Net.disconnected.connect(_on_lost)
	Net.connection_failed.connect(func(reason: String) -> void: _on_lost(reason))
	Net.player_left.connect(_on_player_left)


## A restarted server takes the patches that were live on its base, before
## the main scene loads (from _init: autoloads are made before it, but their
## _ready runs after it).
func _load_applied(path: String) -> void:
	var data: Variant = JSON.parse_string(FileAccess.get_file_as_string(path))
	if not data is Dictionary or str(data.get("base", "")) != base or not data.get("patches") is Array:
		print("Reload: %s is not for base %s; starting without patches" % [path, base])
		return
	for p in data.patches:
		if not p is Dictionary or not _valid_patch(p) or not ProjectSettings.load_resource_pack(str(p.get("pck", "")), true):
			print("Reload: could not load patch %s again" % str(p.get("id", "?") if p is Dictionary else "?"))
			return
		patches.append(_public(p))
	print("Reload: loaded %d live patch(es) on base %s" % [patches.size(), base])


## True when no Persist autoload loads a save here, or its load step ran.
func _persist_loaded() -> bool:
	var persist := get_node_or_null("/root/Persist")
	if persist == null or not persist.has_method("enabled") or not persist.enabled():
		return true
	var report: Variant = persist.get("load_report")
	return report is Dictionary and not report.is_empty()


## {base, patches: [ids]}: what this process runs.
func version() -> Dictionary:
	return {"base": base, "patches": patches.map(func(p: Dictionary) -> String: return str(p.id))}


func _process(delta: float) -> void:
	if not _pending_restore.is_empty() and Net.is_server() and world_state() != null:
		_restore_wait += delta
		if _persist_loaded() or _restore_wait > 5.0:
			_restore_from(_pending_restore)  # after Persist's save: the snapshot is newer
			_pending_restore = ""
	if not control_dir.is_empty() and not _busy:
		_since_poll += delta
		if _since_poll >= REQUEST_POLL:
			_since_poll = 0.0
			_poll_request()
	if _reconnect_in >= 0.0:
		_reconnect_in -= delta
		if _reconnect_in < 0.0:
			_reconnect()
	if not status_file.is_empty():
		_since_status += delta
		if _since_status >= STATUS_EVERY:
			_since_status = 0.0
			_write_status()


# --- server: requests from the host ------------------------------------------

func _poll_request() -> void:
	var path := control_dir.path_join("request.json")
	if not FileAccess.file_exists(path):
		return
	var req: Variant = JSON.parse_string(FileAccess.get_file_as_string(path))
	if not req is Dictionary or int(req.get("seq", -1)) <= _seq_done:
		return
	_seq_done = int(req.seq)
	_busy = true
	var started := Time.get_ticks_msec()
	var result: Dictionary
	match str(req.get("action", "")):
		"patch":
			result = await _serve_patch(req.get("patch", {}))
		"restart":
			result = _serve_restart(str(req.get("base", "")), str(req.get("state_out", "")))
		"resume":
			# A restart that did not happen after all: clients drop the overlay.
			for peer_id in _client_peers():
				_version.rpc_id(peer_id, {"base": base, "patches": patches})
			result = {"ok": true}
		_:
			result = {"ok": false, "error": "unknown action %s" % str(req.get("action"))}
	result["seq"] = _seq_done
	result["ms"] = Time.get_ticks_msec() - started
	result["version"] = version()
	_write_json(control_dir.path_join("result-%d.json" % _seq_done), result)
	_busy = false


func _serve_patch(p: Variant) -> Dictionary:
	if not p is Dictionary or not _valid_patch(p) or not FileAccess.file_exists(str(p.get("pck", ""))):
		return {"ok": false, "error": "bad patch request"}
	if not Net.is_server():
		return {"ok": false, "error": "not a server"}
	if _get_state() == null:
		return {"ok": false, "error": "the world has no WorldState to carry over"}
	var info := _public(p)
	# Only clients on this version take part; the others are catching up and
	# get the new patch list when they join again.
	var peers := _client_peers().filter(func(id: int) -> bool: return _current.has(id))
	_inflight = str(p.id)
	_asked.assign(peers)
	_ready_peers.clear()
	_swapped_peers.clear()
	for peer_id in peers:
		_prepare.rpc_id(peer_id, info)
	var t0 := Time.get_ticks_msec()
	while Time.get_ticks_msec() - t0 < READY_TIMEOUT * 1000.0:
		if peers.all(func(id: int) -> bool: return _ready_peers.has(id) or not Net.players().has(id)):
			break
		await get_tree().process_frame
	var prepare_ms := Time.get_ticks_msec() - t0
	var state: Variant = _get_state()
	# What the world has before the patch: a file the patch adds has nothing to
	# go back to, so the undo pack holds only the files that existed.
	var existed: Array = p.files.filter(func(f: Variant) -> bool: return _exists(str(f)))
	var added: Array = p.files.filter(func(f: Variant) -> bool: return not existed.has(f))
	var err := "the world has no WorldState to carry over" if state == null else _load_and_check(str(p.pck), p.files)
	if not err.is_empty():
		var undo := str(p.get("undo", ""))
		var undo_err := ""
		# A pack cannot be unloaded: the files this patch added stay mapped,
		# so they are withdrawn instead (never compiled again, never part of
		# a later check) until a patch brings them back.
		for f in added:
			_withdrawn[str(f)] = true
		if not undo.is_empty() and FileAccess.file_exists(undo):
			undo_err = _load_and_check(undo, existed)
		elif not existed.is_empty():
			undo_err = "no undo pack for %d changed file(s)" % existed.size()
		for peer_id in _present(peers):
			_cancel.rpc_id(peer_id, str(p.id))
		_inflight = ""
		print("Reload: patch %s failed on the server, rolled back: %s" % [p.id, err])
		return {"ok": false, "error": err, "rolled_back": undo_err.is_empty(), "undo_error": undo_err}
	for f in p.files:
		_withdrawn.erase(str(f))
	patches.append(info)
	var swap_t := Time.get_ticks_msec()
	# Clients that are not ready leave first (catch up and join again), so the
	# new world's spawns never go to a closing connection. So do clients that
	# said hello on the old version while this patch was being prepared: they
	# were never asked, and would stay on the old version for good.
	var resync := _present(peers).filter(func(id: int) -> bool: return _ready_peers.get(id, false) != true)
	# T-54e: so does every other client in the world that was not asked. One
	# the server lost track of (its swap ack came after SWAP_ACK_TIMEOUT on a
	# busy machine) is connected, not current and not catching up: without
	# this it would stay on the old version for good (live test 2, Dec 19:
	# Ben stayed two patches behind while the server and two friends moved on).
	# A client still catching up ignores _resync and joins again on its own.
	for peer_id in _client_peers():
		if not peers.has(peer_id) and not resync.has(peer_id):
			resync.append(peer_id)
	for peer_id in resync:
		_catching_up[peer_id] = true
		_current.erase(peer_id)
		_resync.rpc_id(peer_id)
	var t_leave := Time.get_ticks_msec()
	while Time.get_ticks_msec() - t_leave < 2000 and resync.any(func(id: int) -> bool: return Net.players().has(id)):
		await get_tree().process_frame
	var swapping := _present(peers).filter(func(id: int) -> bool: return not resync.has(id))
	_swap_world(state, func() -> void:
		for peer_id in _present(swapping):
			_current.erase(peer_id)
			_swap.rpc_id(peer_id, str(p.id)))
	var restored := _state_restored
	var t1 := Time.get_ticks_msec()
	while Time.get_ticks_msec() - t1 < SWAP_ACK_TIMEOUT * 1000.0:
		if swapping.all(func(id: int) -> bool: return _swapped_peers.has(id) or not Net.players().has(id)):
			break
		await get_tree().process_frame
	_inflight = ""
	print("Reload: patch %s live (%d files, %d clients, state restored: %s)" % [p.id, p.files.size(), swapping.size(), restored])
	var out := {
		"ok": true, "prepare_ms": prepare_ms, "swap_ms": Time.get_ticks_msec() - swap_t,
		"clients": _swapped_peers.duplicate(), "resync": resync, "state_restored": restored,
	}
	if not restored:
		out["warning"] = "the world state did not fit the new version: the world started fresh"
	return out


func _exists(path: String) -> bool:
	return not _withdrawn.has(path) and (ResourceLoader.exists(path) or FileAccess.file_exists(path) or FileAccess.file_exists(path + ".remap"))


func _present(ids: Array) -> Array[int]:
	var out: Array[int] = []
	for id in ids:
		if Net.players().has(id):
			out.append(id)
	return out


func _serve_restart(new_base: String, state_out: String) -> Dictionary:
	if state_out.is_empty():
		return {"ok": false, "error": "no state_out"}
	var state: Variant = _get_state()
	if state == null:
		return {"ok": false, "error": "no world state to snapshot"}
	_write_json(state_out, {"state": JSON.from_native(state)})
	for peer_id in _client_peers():
		_restarting.rpc_id(peer_id, new_base)
	print("Reload: snapshot for restart on %s" % new_base)
	return {"ok": true}


## A catching-up peer left: its player (named in the world state) gets its
## state back when it joins again (WorldState.set_state keeps players that
## are not in the world yet until they appear).
func _on_player_left(peer_id: int) -> void:
	_current.erase(peer_id)
	if not _catching_up.has(peer_id) or not Net.is_server():
		return
	_catching_up.erase(peer_id)
	var before: Variant = _get_state()
	await get_tree().process_frame  # the player node is freed by now
	var after: Variant = _get_state()
	if not before is Dictionary or not after is Dictionary:
		return
	var had: Variant = before.get("players")
	var has: Variant = after.get("players")
	if not had is Dictionary or not has is Dictionary:
		return
	for who in _carry.keys():
		if has.has(who):
			_carry.erase(who)  # back in the world: already restored
	for who in had:
		if not has.has(who):
			_carry[who] = had[who]
	if _carry.is_empty():
		return
	var state: Dictionary = after.duplicate(true)
	state["players"] = _carry.duplicate(true)
	world_state().set_state(state)


func _restore_from(path: String) -> void:
	var data: Variant = JSON.parse_string(FileAccess.get_file_as_string(path))
	var ok := false
	if data is Dictionary and data.has("state"):
		var state: Variant = JSON.to_native(data.state)
		var ws := world_state()
		if state is Dictionary and ws != null:
			ok = bool(ws.set_state(state))
			_carry = _players_of(state)
	print("Reload: restored the world from the restart snapshot: %s" % ok)
	_write_json(control_dir.path_join("restored.json") if not control_dir.is_empty() else path + ".done", {"ok": ok})


func _client_peers() -> Array[int]:
	var out: Array[int] = []
	for id in Net.players():
		if id != 1:
			out.append(id)
	return out


# --- loading a pack -----------------------------------------------------------

## Loads the pack over res:// and reloads every changed file in place (scripts
## keep their running instances, scenes and resources are replaced in the
## cache, so preload() constants see the new data). Returns "" or the error.
func _load_and_check(pck: String, files: Array) -> String:
	if not ProjectSettings.load_resource_pack(pck, true):
		return "could not load %s" % pck.get_file()
	var errors: Array[String] = []
	var scripts := {}
	for f in files:
		var path := str(f)
		if path.get_extension() == "gd":
			scripts[path] = true
	for path in scripts:
		var s: Variant = ResourceLoader.load(path, "", ResourceLoader.CACHE_MODE_IGNORE)
		if s == null or not (s as Script).can_instantiate():
			errors.append("script %s does not load (parse error?)" % path)
	# Scripts that inherit or inline a changed one compile again too.
	for path in _game_scripts():
		if not scripts.has(path) and ResourceLoader.has_cached(path):
			var s: Variant = ResourceLoader.load(path, "", ResourceLoader.CACHE_MODE_IGNORE)
			if s == null or not (s as Script).can_instantiate():
				errors.append("script %s does not compile against the change" % path)
	for f in files:
		var path := str(f)
		if path.get_extension() != "gd" and ResourceLoader.has_cached(path):
			if ResourceLoader.load(path, "", ResourceLoader.CACHE_MODE_REPLACE) == null:
				errors.append("resource %s does not load" % path)
	if errors.is_empty():
		var main := _main_scene_path()
		var ps: Variant = ResourceLoader.load(main) if not main.is_empty() else null
		var probe: Node = (ps as PackedScene).instantiate() if ps is PackedScene else null
		if probe == null:
			errors.append("main scene %s does not instance" % main)
		else:
			probe.free()
	return "; ".join(errors)


## Every game script under res:// except autoloads and the Net/Reload addons
## (those only change on the restart path).
func _game_scripts() -> Array[String]:
	var skip := {}
	for prop in ProjectSettings.get_property_list():
		var key := str(prop.name)
		if key.begins_with("autoload/"):
			skip[str(ProjectSettings.get_setting(key)).trim_prefix("*")] = true
	var out: Array[String] = []
	_walk("res://", out, skip)
	out.sort()
	return out


func _walk(dir: String, out: Array[String], skip: Dictionary) -> void:
	for d in DirAccess.get_directories_at(dir):
		if d.begins_with(".") or d in ["addons"]:
			if d == "addons":
				for a in DirAccess.get_directories_at(dir.path_join(d)):
					if not a in ["bp_net", "bp_reload", "gut", "buildparty_ci"]:
						_walk(dir.path_join(d).path_join(a), out, skip)
			continue
		_walk(dir.path_join(d), out, skip)
	for f in DirAccess.get_files_at(dir):
		var name := f.trim_suffix(".remap")
		if name.get_extension() == "gd":
			var path := dir.path_join(name)
			if not skip.has(path) and not out.has(path) and not _withdrawn.has(path):
				out.append(path)


func _main_scene_path() -> String:
	var cur := get_tree().current_scene
	if cur != null and not cur.scene_file_path.is_empty():
		return cur.scene_file_path
	return str(ProjectSettings.get_setting("application/run/main_scene", ""))


## Frees the running world and adds a new instance of the main scene in its
## place. between() runs after the free and before the add (RPCs sent there
## reach clients after the despawns and before the new spawns).
func _swap_world(state: Variant, between: Callable = Callable()) -> void:
	var tree := get_tree()
	var old := tree.current_scene
	var path := _main_scene_path()
	var parent: Node = old.get_parent() if old != null else tree.root
	var index := old.get_index() if old != null else -1
	if old != null:
		parent.remove_child(old)
		old.free()
	if between.is_valid():
		between.call()
	var ps: PackedScene = ResourceLoader.load(path)
	var world := ps.instantiate()
	parent.add_child(world)
	if index >= 0:
		parent.move_child(world, mini(index, parent.get_child_count() - 1))
	tree.current_scene = world
	_state_restored = true
	if state != null and Net.is_server():
		var ws := world_state()
		_state_restored = ws != null and bool(ws.set_state(state))
		if _state_restored:
			_carry = _players_of(state)
	reloaded.emit(version())


static func _players_of(state: Variant) -> Dictionary:
	var p: Variant = state.get("players") if state is Dictionary else null
	return (p as Dictionary).duplicate(true) if p is Dictionary else {}


func world_state() -> Node:
	var tree := get_tree()
	var node := tree.get_first_node_in_group(WORLD_GROUP)
	if node == null and tree.current_scene != null:
		node = tree.current_scene.get_node_or_null("WorldState")
	if node != null and node.has_method("get_state") and node.has_method("set_state"):
		return node
	return null


func _get_state() -> Variant:
	var ws := world_state()
	return ws.get_state() if ws != null else null


# --- RPCs: server -> client ---------------------------------------------------

@rpc("authority", "call_remote", "reliable")
func _prepare(info: Dictionary) -> void:
	if _catching:
		return
	if not _valid_patch(info):
		_prepared_ack.rpc_id(1, str(info.get("id", "")), false)
		return
	var path := await _download(info)
	if not path.is_empty():
		_prepared[str(info.id)] = path
	if Net.is_online_client():
		_prepared_ack.rpc_id(1, str(info.id), not path.is_empty())


@rpc("authority", "call_remote", "reliable")
func _swap(id: String) -> void:
	if _catching:
		return
	var info := _info_by_id(id)
	var path := str(_prepared.get(id, ""))
	var err := "not downloaded" if path.is_empty() else _load_and_check(path, info.get("files", []))
	if err.is_empty():
		patches.append(info)
		_swap_world(null)
	_prepared.erase(id)
	_swapped_ack.rpc_id(1, id, err.is_empty())
	if not err.is_empty():
		print("Reload: patch %s failed here (%s): full reconnect" % [id, err])
		_resync()


@rpc("authority", "call_remote", "reliable")
func _cancel(id: String) -> void:
	_prepared.erase(id)
	_last_prepare_info.erase(id)


## Leave, catch up on the server's version, join again.
@rpc("authority", "call_remote", "reliable")
func _resync() -> void:
	if _catching:
		return
	_catch_ups += 1
	if _catch_ups > MAX_CATCH_UPS:
		_show_overlay("could not update the world: reload the game")
		return
	_show_overlay(OVERLAY_TEXT)
	Net.leave()
	_reconnect_in = 0.0


@rpc("authority", "call_remote", "reliable")
func _restarting(new_base: String) -> void:
	print("Reload: the world restarts on %s" % new_base)
	_awaiting_restart = true
	_show_overlay(OVERLAY_TEXT)
	# T-20d: Net reconnects when the connection goes; an announced restart is back soon.
	if Net.has_method("expect_restart"):
		Net.expect_restart()


@rpc("authority", "call_remote", "reliable")
func _version(info: Dictionary) -> void:
	_reload_seen = true
	if _catching:
		return
	var server_base := str(info.get("base", ""))
	var server_patches: Array = info.get("patches", [])
	if server_base != base:
		_restart_client(server_base)
		return
	var mine: Array = version().patches
	var theirs: Array = server_patches.map(func(p: Variant) -> String: return str(p.get("id", "")) if p is Dictionary else "")
	if mine == theirs:
		_awaiting_restart = false
		_other_base = false
		_catch_ups = 0
		_hide_overlay()
		return
	if theirs.slice(0, mine.size()) != mine:
		_restart_client(server_base)  # the server went another way (a rollback): start clean
		return
	_catch_up(server_patches.slice(mine.size()))


# --- RPCs: client -> server ---------------------------------------------------

@rpc("any_peer", "call_remote", "reliable")
func _hello(client_base: String, client_patches: Array) -> void:
	if not Net.is_server():
		return
	var who := Net.sender()
	var v := version()
	if client_base == v.base and client_patches == v.patches:
		_current[who] = true
		_catching_up.erase(who)
	else:
		_current.erase(who)
		_catching_up[who] = true
	_version.rpc_id(who, {"base": base, "patches": patches})


@rpc("any_peer", "call_remote", "reliable")
func _prepared_ack(id: String, ok: bool) -> void:
	if Net.is_server() and id == _inflight and _asked.has(Net.sender()):
		_ready_peers[Net.sender()] = ok


@rpc("any_peer", "call_remote", "reliable")
func _swapped_ack(id: String, ok: bool) -> void:
	if not Net.is_server():
		return
	if id == _inflight and _asked.has(Net.sender()) and not _swapped_peers.has(Net.sender()):
		_swapped_peers[Net.sender()] = ok
		if ok:
			_current[Net.sender()] = true
	elif ok and _inflight.is_empty() and not patches.is_empty() and str(patches.back().get("id", "")) == id:
		# T-54e: a late ack for the patch that is live now: that client runs
		# our version, so it is current again (it gets the next patch).
		_current[Net.sender()] = true


# --- client side ----------------------------------------------------------------


func _info_by_id(id: String) -> Dictionary:
	return _last_prepare_info.get(id, {})


func _on_connected(_id: int) -> void:
	_reconnect_in = -1.0
	_lost_tries = 0
	_hello.rpc_id(1, base, version().patches)


func _on_lost(reason: String = "") -> void:
	if Net.is_server():
		return
	# T-20d: Net reconnects a lost world itself (backoff, fresh tickets). It
	# gets here only when it gave up ("world down": its banner says so) or the
	# server said goodbye: stop, and leave the words to Net (or to the "new
	# version" overlay when the world went on to a build this client lacks).
	var net_phase := str(Net.status().get("phase", "")) if Net.has_method("status") else ""
	if reason == "world down" or net_phase == "left":
		_awaiting_restart = false
		_reconnect_in = -1.0
		if not _other_base:
			_hide_overlay()
		return
	# Expected (a restart, a catch-up) or not (a lost _restarting, a crash):
	# a client of a Reload server keeps trying for a while.
	if _awaiting_restart or not _overlay_text.is_empty() or _reload_seen:
		_lost_tries += 1
		if _lost_tries > MAX_LOST_TRIES:
			_show_overlay("the world is gone: join again from the party")
			return
		if _overlay_text.is_empty():
			_show_overlay(OVERLAY_TEXT if _awaiting_restart else "reconnecting...")
		_reconnect_in = RECONNECT_EVERY


## Re-instance the main scene: it joins again in _ready (Net.mode() is "none").
func _reconnect() -> void:
	if Net.mode() != "none":
		return
	_swap_world(null)


func _catch_up(missing: Array) -> void:
	_show_overlay(OVERLAY_TEXT)
	_catch_ups += 1
	if _catch_ups > MAX_CATCH_UPS:
		_show_overlay("could not update the world: reload the game")
		Net.leave()
		return
	_catching = true
	var paths: Array[String] = []
	for p in missing:
		if not p is Dictionary or not _valid_patch(p):
			_catching = false
			_restart_client(base)
			return
		var path := await _download(p)
		if path.is_empty():
			_catching = false
			Net.leave()
			_reconnect_in = RECONNECT_EVERY * 4.0
			return
		paths.append(path)
	Net.leave()
	for i in missing.size():
		var err := _load_and_check(paths[i], missing[i].files)
		if not err.is_empty():
			print("Reload: catching up on %s failed: %s" % [missing[i].id, err])
			_catching = false
			_reconnect_in = RECONNECT_EVERY * 4.0
			return
		patches.append(_public(missing[i]))
	print("Reload: caught up to %s" % [version()])
	_catching = false
	_swap_world(null)  # joins again


## T-26: the page of a party's own web build has its base in the path
## (/party-worlds/<party>/<key>/<base>/index.html) and the fragment (#base=, T-26d; ?base= before):
## move both to the new base. Any other page (the image's /worlds/<slug>/
## build, which serves the current base) just reloads.
static func _web_restart_js(old_base: String, new_base: String) -> String:
	return ("(function(o,n){var u=new URL(window.location.href);var s='/'+encodeURIComponent(o)+'/index.html';"
		+ "var h=new URLSearchParams(u.hash.slice(1));var q=h.has('base')?h:u.searchParams;"
		+ "if(o&&q.get('base')===o&&u.pathname.slice(-s.length)===s){"
		+ "u.pathname=u.pathname.slice(0,-s.length)+'/'+encodeURIComponent(n)+'/index.html';q.set('base',n);if(q===h){u.hash=h.toString();}"
		+ "window.location.replace(u.toString());}else{window.location.reload();}})(%s,%s)") % [JSON.stringify(old_base), JSON.stringify(new_base)]


## Another base build: the web page reloads (the play page serves the current
## base); a desktop client restarts itself on <reload-bases>/<base>/.
func _restart_client(new_base: String) -> void:
	_show_overlay(OVERLAY_TEXT)
	var dir := bases_dir.path_join(new_base)
	if not OS.has_feature("web") and (bases_dir.is_empty() or not FileAccess.file_exists(dir.path_join("project.godot"))):
		_show_overlay(NEW_VERSION_TEXT)
		_other_base = true
		# T-20d: a restart that fails rolls the world back to this client's
		# build (T-20c): keep reconnecting a while instead of leaving for good.
		if Net.has_method("reconnect") and Net.reconnect("the world runs build %s" % new_base, NEW_VERSION_TEXT):
			return
		Net.leave()
		return
	Net.leave()
	if OS.has_feature("web"):
		# T-20d: the new page's first join keeps trying until the world is back.
		JavaScriptBridge.eval("try{sessionStorage.setItem('bp-reconnect','1')}catch(e){}")
		JavaScriptBridge.eval(_web_restart_js(base, new_base))
		return
	var args: Array[String] = []
	var engine_args := OS.get_cmdline_args()
	var i := 0
	while i < engine_args.size():
		var a := engine_args[i]
		if a == "--path" and i + 1 < engine_args.size():
			i += 2
			continue
		if a.begins_with("--path="):
			i += 1
			continue
		args.append(a)
		i += 1
	# get_cmdline_args() leaves out the engine flags Godot consumed: carry
	# the ones that shape this process over by what it runs with now.
	if DisplayServer.get_name() == "headless":
		if not args.has("--headless"):
			args.push_front("--headless")
	else:
		var size := DisplayServer.window_get_size()
		args.append_array([
			"--rendering-method", RenderingServer.get_current_rendering_method(),
			"--rendering-driver", RenderingServer.get_current_rendering_driver_name(),
			"--resolution", "%dx%d" % [size.x, size.y],
		])
	if not args.has("--audio-driver"):
		args.append_array(["--audio-driver", AudioServer.get_driver_name()])
	args.append_array(["--path", ProjectSettings.globalize_path(dir)])
	args.append("--")
	for a in OS.get_cmdline_user_args():
		if not a.begins_with("--reload-base=") and a != "--reconnect":
			args.append(a)
	args.append("--reload-base=" + new_base)
	# T-20d: the restarted client's first join keeps trying until the world is back.
	args.append("--reconnect")
	print("Reload: restarting on base %s: %s" % [new_base, " ".join(args)])
	OS.set_restart_on_exit(true, PackedStringArray(args))
	get_tree().quit()


func _download(info: Dictionary) -> String:
	_last_prepare_info[str(info.id)] = _public(info)
	var url := _absolute(str(info.url))
	if url.is_empty():
		return ""
	var dir := "user://bp_reload"
	DirAccess.make_dir_recursive_absolute(dir)
	var path := dir.path_join("%s.pck" % str(info.id).validate_filename())
	var req := HTTPRequest.new()
	req.download_file = path
	# T-94: 20 s timed out on a busy machine (live party run, every client at once); a patch is small.
	req.timeout = 60.0
	add_child(req)
	# T-20b: the party server serves patches to members only; the party's
	# game token (what Net joined with) says so.
	var headers := PackedStringArray()
	var tok: Variant = Net.get("_token")
	if tok is String and not str(tok).is_empty():
		headers.append("X-BP-Game-Token: " + str(tok))
	if req.request(url, headers) != OK:
		req.queue_free()
		return ""
	var res: Array = await req.request_completed
	req.queue_free()
	if int(res[0]) != HTTPRequest.RESULT_SUCCESS or int(res[1]) != 200:
		print("Reload: download of %s failed (result %d, HTTP %d)" % [info.id, res[0], res[1]])
		return ""
	if FileAccess.get_sha256(path) != str(info.sha256):
		print("Reload: %s does not match its SHA-256" % info.id)
		return ""
	return path


func _absolute(url: String) -> String:
	if url.begins_with("http://") or url.begins_with("https://"):
		return url
	if not url.begins_with("/"):
		return ""
	var origin := http_base
	if OS.has_feature("web"):
		var o: Variant = JavaScriptBridge.eval("window.location.origin")
		origin = str(o) if o != null else ""
	return "" if origin.is_empty() else origin.trim_suffix("/") + url


func _valid_patch(p: Dictionary) -> bool:
	var id := str(p.get("id", ""))
	var files: Variant = p.get("files")
	if id.is_empty() or id != id.validate_filename() or not files is Array:
		return false
	for f in files:
		if not f is String or not str(f).begins_with("res://") or str(f).contains(".."):
			return false
	return str(p.get("sha256", "")).length() == 64 and str(p.get("url", "")) != ""


## What clients may see of a patch (no server paths).
func _public(p: Dictionary) -> Dictionary:
	return {"id": str(p.id), "url": str(p.url), "sha256": str(p.sha256), "files": Array(p.files).map(func(f: Variant) -> String: return str(f))}


# --- overlay, status ----------------------------------------------------------------

func _show_overlay(text: String) -> void:
	if DisplayServer.get_name() == "headless":
		_overlay_text = text
		return
	if _overlay == null:
		_overlay = CanvasLayer.new()
		_overlay.layer = 128
		var bg := ColorRect.new()
		bg.color = Color(0, 0, 0, 0.6)
		bg.set_anchors_preset(Control.PRESET_FULL_RECT)
		_overlay.add_child(bg)
		var label := Label.new()
		label.name = "Text"
		label.set_anchors_preset(Control.PRESET_FULL_RECT)
		label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
		label.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
		label.add_theme_font_size_override(&"font_size", 28)
		_overlay.add_child(label)
		add_child(_overlay)
	(_overlay.get_node("Text") as Label).text = text
	_overlay.visible = true
	_overlay_text = text



func _hide_overlay() -> void:
	_overlay_text = ""
	if _overlay != null:
		_overlay.visible = false


func overlay_text() -> String:
	return _overlay_text


func _write_status() -> void:
	var s := {
		"t": Time.get_ticks_msec(), "mode": Net.mode(), "me": Net.my_id(), "version": version(),
		"overlay": _overlay_text,
	}
	if Net.is_server():
		s["players"] = _client_peers().size()
		s["current"] = _current.keys().filter(func(id: int) -> bool: return Net.players().has(id)).size()
	var world := get_tree().current_scene
	if world != null and world.has_method("state"):
		s["state"] = world.state()
	_write_json(status_file, s)


func _write_json(path: String, data: Variant) -> void:
	var tmp := path + ".tmp"
	var f := FileAccess.open(tmp, FileAccess.WRITE)
	if f == null:
		return
	f.store_string(JSON.stringify(data))
	f.close()
	DirAccess.rename_absolute(tmp, path)


static func _parse(args: PackedStringArray) -> Dictionary:
	var out := {}
	for a in args:
		if a.begins_with("--") and a.contains("="):
			out[a.substr(2, a.find("=") - 2)] = a.substr(a.find("=") + 1)
	return out


static func _page_param(key: String) -> String:
	var v: Variant = JavaScriptBridge.eval("(function(k){var h=new URLSearchParams(location.hash.slice(1));return h.has(k)?h.get(k):(new URLSearchParams(location.search).get(k)||'')})('%s')" % key.uri_encode())
	return str(v) if v != null else ""
