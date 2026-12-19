extends Node
## T-26 world e2e probe. Test only: the e2e server adds it to the party's
## game as the autoload "WorldProbe"; it is never part of a kit.
## - Game server: writes what the world holds to $BP_GAME_PROBE_OUT/server.json
##   every 0.2 s (atomically).
## - Web client: puts the same as JSON in window.__bpProbe, and drives its own
##   hero from window.__bpInput ([x, y]; null lets go).
## What it reports: Reload's version and overlay, every hero (by name: place,
## speed, coins, member id), and the tuning a change edits (the player's
## SPEED and JUMP_VELOCITY, the critter's SPEED), read from the scripts the
## world runs right now, so a live patch shows up here.
## T-26b: every hero and critter instance reports its own tuning
## ("instances"); "tuning" holds a value only when every instance agrees
## (null when one differs), so one node still on the old script fails.

var _since := 0.0
var _out := ""
var _picks := 0  # call-outs the picker sent from this tab


func _ready() -> void:
	_out = OS.get_environment("BP_GAME_PROBE_OUT")
	process_mode = Node.PROCESS_MODE_ALWAYS


func _process(delta: float) -> void:
	# T-15f: where the critters are, every frame (the e2e reads and clicks in one step from this,
	# so a walking critter is at most a frame or two from where the click lands).
	if OS.has_feature("web"):
		var w := DisplayServer.window_get_size()
		var aim := {"window": [w.x, w.y], "critters_at": _critters_at()}
		JavaScriptBridge.eval("window.__bpCritters = %s;" % JSON.stringify(JSON.stringify(aim)))
	_since += delta
	if _since < 0.2:
		return
	_since = 0.0
	var data := _snapshot()
	if OS.has_feature("web"):
		JavaScriptBridge.eval("window.__bpProbe = %s;" % JSON.stringify(JSON.stringify(data)))
		var raw: Variant = JavaScriptBridge.eval("JSON.stringify(window.__bpInput === undefined ? null : window.__bpInput)")
		var input: Variant = JSON.parse_string(str(raw)) if raw != null else null
		var me := _me()
		if me != null:
			me.input_override = Vector2(float(input[0]), float(input[1])) if input is Array and input.size() == 2 else null
	elif Net.is_server() and not _out.is_empty():
		DirAccess.make_dir_recursive_absolute(_out)
		var file := _out.path_join("server.json")
		var f := FileAccess.open(file + ".tmp", FileAccess.WRITE)
		if f == null:
			return
		f.store_string(JSON.stringify(data))
		f.close()
		DirAccess.rename_absolute(file + ".tmp", file)


func _snapshot() -> Dictionary:
	var players := {}
	var instances := {"player_speed": [], "jump_velocity": [], "critter_speed": []}
	for p in _players():
		players[p.display_name] = {
			"pos": [snappedf(p.position.x, 0.01), snappedf(p.position.y, 0.01)],
			"vel": [snappedf(p.velocity.x, 0.01), snappedf(p.velocity.y, 0.01)],
			"coins": p.get("coins") if p.get("coins") != null else 0, "member": str(p.get("member_id")),
		}
		var c := _constants(p.get_script())
		# T-94: kits without these constants (arena, open-world) report no tuning.
		if c.get("SPEED") != null:
			instances["player_speed"].append(c.get("SPEED"))
		if c.get("JUMP_VELOCITY") != null:
			instances["jump_velocity"].append(c.get("JUMP_VELOCITY"))
	var critters := 0
	var picker := get_tree().root.find_child("Callout", true, false)
	if picker != null and picker.has_signal(&"picked") and not picker.is_connected(&"picked", _on_picked):
		picker.connect(&"picked", _on_picked)
	for n in get_tree().get_nodes_in_group(&"kit_freezable"):
		var s: Script = n.get_script()
		if s != null and _extends(s, "critter.gd"):
			critters += 1
			instances["critter_speed"].append(_constants(s).get("SPEED"))
	var tuning := {}
	for k in instances:
		if not instances[k].is_empty():
			tuning[k] = _agreed(instances[k])
	var v: Dictionary = Reload.version() if has_node("/root/Reload") else {}
	return {
		"t": Time.get_ticks_msec(), "mode": Net.mode(), "me": Net.my_id(),
		"version": v, "overlay": Reload.overlay_text() if has_node("/root/Reload") else "",
		"players": players, "tuning": tuning, "instances": instances, "critters": critters, "critters_at": _critters_at(),
		# The call-out picker's state: in call-out mode, and how many picks it sent (to tell a missed click from a lost message).
		"callout": {"active": bool(picker.get("active")), "sent": _picks} if picker != null else {},
		"window": [DisplayServer.window_get_size().x, DisplayServer.window_get_size().y],
	}


## Every live critter's click point in window pixels, on or off screen: [x, y, bp_id].
## T-15f: not the picker's screen_pos_of, which counts points up to its pick radius past the
## edge as on screen; the e2e decides what a click can reach (probe-check.ts critterTarget).
## The centre of its body (its collision shape): the node's and the sprite's origin is at its
## feet, on the block or spike below, where a click picks that instead.
func _critters_at() -> Array:
	var out := []
	for n in get_tree().get_nodes_in_group(&"kit_freezable"):
		var s: Script = n.get_script()
		if s == null or not _extends(s, "critter.gd") or n.get("dead") or not (n as CanvasItem).is_visible_in_tree():
			continue
		var shape: Variant = n.get_node_or_null("CollisionShape2D")
		var item: CanvasItem = shape if shape is CanvasItem else n
		var w: Vector2 = get_viewport().get_screen_transform() * item.get_global_transform_with_canvas().origin
		out.append([snappedf(w.x, 0.1), snappedf(w.y, 0.1), str(n.get_meta(&"bp_id", ""))])
	return out


## The one value every instance has, or null when any differs.
static func _agreed(values: Array) -> Variant:
	for x in values:
		if x != values[0]:
			return null
	return values[0]


func _on_picked(_msg: Dictionary) -> void:
	_picks += 1


func _constants(s: Script) -> Dictionary:
	var out := {}
	while s != null:
		var m := s.get_script_constant_map()
		for k in m:
			if not out.has(k):
				out[k] = m[k]
		s = s.get_base_script()
	return out


func _extends(s: Script, file: String) -> bool:
	while s != null:
		if s.resource_path.ends_with(file):
			return true
		s = s.get_base_script()
	return false


func _players() -> Array:
	var w := get_tree().current_scene
	if w == null or not w.has_method("player_nodes"):
		return []
	return w.player_nodes()


func _me() -> Node:
	for p in _players():
		if String(p.name) == str(Net.my_id()):
			return p
	return null
