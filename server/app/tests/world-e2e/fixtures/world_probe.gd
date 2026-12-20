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
		_pixels_on_ask()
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
			# T-96: what the stricter bar measures: points of any kind, and the hero's on-screen size.
			"score": _score(p), "size": snappedf(_visual_size(p), 0.1),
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
		"census": _census(), "others": _others(),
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


# ---------------------------------------------------------------- T-96: the stricter bar

const SCORE_KEYS := ["coins", "goals", "xp", "kills", "score", "points", "stars", "gems"]
var _pixel_ask := -1


## Every number a hero carries as points, added up (kits name them differently).
func _score(p: Node) -> int:
	var n := 0
	for k in SCORE_KEYS:
		var v: Variant = p.get(k)
		if v is int or v is float:
			n += int(v)
	return n


## The hero's largest drawn dimension in world units: each sprite's size times its global scale.
func _visual_size(p: Node) -> float:
	var best := 0.0
	var stack: Array[Node] = [p]
	while not stack.is_empty():
		var n: Node = stack.pop_back()
		stack.append_array(n.get_children())
		var size := Vector2.ZERO
		if n is Sprite2D and n.texture != null:
			size = n.get_rect().size
		elif n is AnimatedSprite2D and n.sprite_frames != null and n.sprite_frames.has_animation(n.animation):
			var t: Texture2D = n.sprite_frames.get_frame_texture(n.animation, n.frame)
			if t != null:
				size = t.get_size()
		elif n is Polygon2D and n.polygon.size() > 0:
			var r := Rect2(n.polygon[0], Vector2.ZERO)
			for q in n.polygon:
				r = r.expand(q)
			size = r.size
		if size != Vector2.ZERO and n is Node2D:
			var sc: Vector2 = (n as Node2D).global_scale.abs()
			best = maxf(best, maxf(size.x * sc.x, size.y * sc.y))
	return best


## Nodes in the world by token: the node's name and its script's file name, snake_case and each word.
func _census() -> Dictionary:
	var out := {}
	var w := get_tree().current_scene
	if w == null:
		return out
	var stack: Array[Node] = [w]
	var seen := 0
	while not stack.is_empty() and seen < 4000:
		var n: Node = stack.pop_back()
		seen += 1
		stack.append_array(n.get_children())
		var tokens := {}
		_tokens(String(n.name), tokens)
		var sc: Script = n.get_script()
		if sc != null and not sc.resource_path.is_empty():
			_tokens(sc.resource_path.get_file().get_basename(), tokens)
		for t in tokens:
			out[t] = int(out.get(t, 0)) + 1
	return out


static func _tokens(raw: String, into: Dictionary) -> void:
	var snake := raw.replace("@", "").to_snake_case().strip_edges()
	var clean := ""
	for c in snake:
		clean += c if (c >= "a" and c <= "z") or c == "_" else "_"
	while clean.contains("__"):
		clean = clean.replace("__", "_")
	clean = clean.trim_prefix("_").trim_suffix("_")
	if clean.length() < 3:
		return
	into[clean] = true
	for part in clean.split("_", false):
		if part.length() >= 3:
			into[part] = true


## Moving bodies that are not heroes (critters, enemies): how many, and their mean speed.
func _others() -> Dictionary:
	var heroes := {}
	for p in _players():
		heroes[p] = true
	var w := get_tree().current_scene
	var speeds: Array[float] = []
	if w != null:
		var stack: Array[Node] = [w]
		while not stack.is_empty():
			var n: Node = stack.pop_back()
			stack.append_array(n.get_children())
			if heroes.has(n):
				continue
			var v := 0.0
			if n is CharacterBody2D:
				v = (n as CharacterBody2D).velocity.length()
			elif n is CharacterBody3D:
				v = (n as CharacterBody3D).velocity.length()
			elif n is RigidBody2D:
				v = (n as RigidBody2D).linear_velocity.length()
			if v > 1.0:
				speeds.append(v)
	var mean := 0.0
	for x in speeds:
		mean += x
	return {"count": speeds.size(), "mean": snappedf(mean / speeds.size(), 0.01) if speeds.size() > 0 else 0.0}


## Web client: when the e2e asks (window.__bpPixelAsk = n), the screen as 48x27 RGB in window.__bpPixels.
func _pixels_on_ask() -> void:
	var ask: Variant = JavaScriptBridge.eval("window.__bpPixelAsk === undefined ? -1 : window.__bpPixelAsk")
	if ask == null or int(ask) == _pixel_ask or int(ask) < 0:
		return
	_pixel_ask = int(ask)
	var img := get_viewport().get_texture().get_image()
	if img == null:
		return
	img.convert(Image.FORMAT_RGB8)
	img.resize(48, 27, Image.INTERPOLATE_BILINEAR)
	var px := PackedInt32Array()
	for y in 27:
		for x in 48:
			var c := img.get_pixel(x, y)
			px.append(c.r8)
			px.append(c.g8)
			px.append(c.b8)
	JavaScriptBridge.eval("window.__bpPixels = %s;" % JSON.stringify({"ask": _pixel_ask, "rgb": Array(px)}))
