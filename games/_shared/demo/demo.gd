extends RefCounted
## BuildParty input demo replayer (T-08c). A demo is a worker-written script of
## timed inputs plus state checks that proves one mechanic works:
## games/<slug>/.buildparty/demos/<taskId>.json, format in demo.schema.json and
## README.md here.
##
## The playtester (server/gates/godot/playtest.gd) enables it with
## `-- --demo=/abs/demo.json`: the gates copy this file next to playtest.gd in
## the game's addons/buildparty_ci/ (never shipped), so no game needs an
## autoload entry. playtest.gd then drives it once per frame at a fixed 30 fps
## with a seeded RNG, so the same demo on the same build gives the same result.
##
## What it does each frame (demo time t_ms counts from when the game is in
## play, after any start menu):
##   1. press or release the inputs whose time has come (the action and its
##      bound keys, through playtest.gd);
##   2. sample the expectations: a point check at t_ms, or a min / max over a
##      window from_ms..to_ms; `relative` checks subtract the value at t 0;
##   3. save a screenshot at each marked time and frames for a contact sheet.
## At the end it writes demo-result.json in the output folder and returns the
## same result to playtest.gd, which prints it as the `demo_end` event.

const MAX_MS := 30000
const SEQ_FRAMES := 8

var demo: Dictionary = {}
var duration_ms := 0.0

var _tree: SceneTree
var _player: Node
var _out := ""
var _emit: Callable
var _grab: Callable
var _press: Callable
var _release: Callable
## Finds the player again (set by playtest.gd): games that reload their level
## (a grid puzzle on reset) free the player the demo started with. On the one
## frame between freeing the old level and adding the new one there is no
## player yet, so time checks a few frames after a reload.
var _refind: Callable

var _inputs: Array = []
var _next_input := 0
var _held: Dictionary = {}
## Keys (T-95 key inputs) still down, released at the end like held actions.
var _held_keys: Dictionary = {}
var _shots: Array = []
var _shot_paths: Array = []
var _expect: Array = []
var _state: Array = []  # per expectation: {done, ok, actual, detail, have, acc, base, err}
## T-54b fix: a point check whose node is not there yet (a player that spawns a
## few frames late, a node added on the first tick) keeps trying this long
## after its t_ms before it fails. Range checks skip frames with no value.
const GRACE_MS := 1000.0
var _seq_times: Array[float] = []
var _seq_images: Array[Image] = []
var _started := false
var _finished := false
var _frames := 0


## Read and check a demo file. Returns {"demo": Dictionary} or {"error": String}.
## The gates validate the full schema first; this repeats the checks the
## replayer relies on, so a bad file never half-runs.
static func load_file(path: String) -> Dictionary:
	if not FileAccess.file_exists(path):
		return {"error": "demo file not found: %s" % path}
	var parsed: Variant = JSON.parse_string(FileAccess.get_file_as_string(path))
	if not parsed is Dictionary:
		return {"error": "demo file is not a JSON object"}
	var d: Dictionary = parsed
	if int(d.get("version", 0)) != 1:
		return {"error": "demo version must be 1"}
	var dur := float(d.get("duration_ms", 0))
	if dur <= 0.0 or dur > MAX_MS:
		return {"error": "duration_ms must be between 1 and %d" % MAX_MS}
	if not d.get("inputs", []) is Array or not d.get("expect", []) is Array or (d.get("expect", []) as Array).is_empty():
		return {"error": "a demo needs an inputs list and at least one expectation"}
	for i in d.get("inputs", []):
		if i is Dictionary and i.has("key"):
			if OS.find_keycode_from_string(str(i.key)) == KEY_NONE:
				return {"error": "unknown key %s" % JSON.stringify(i.key)}
			continue
		if not i is Dictionary or not InputMap.has_action(StringName(str(i.get("action", "")))):
			return {"error": "unknown input action %s (not in the game's input map)" % JSON.stringify(i.get("action", null) if i is Dictionary else i)}
	return {"demo": d}


func setup(d: Dictionary, tree: SceneTree, out: String, emit: Callable, grab: Callable, press: Callable, release: Callable) -> void:
	demo = d
	duration_ms = float(d.get("duration_ms", 0))
	_tree = tree
	_out = out
	_emit = emit
	_grab = grab
	_press = press
	_release = release
	_inputs = (d.get("inputs", []) as Array).duplicate()
	# Stable order by time: same-time events keep their file order.
	var keyed: Array = []
	for i in _inputs.size():
		keyed.append([float(_inputs[i].get("t_ms", 0)), i, _inputs[i]])
	keyed.sort_custom(func(a: Array, b: Array) -> bool: return a[0] < b[0] or (a[0] == b[0] and a[1] < b[1]))
	_inputs = keyed.map(func(k: Array) -> Dictionary: return k[2])
	_shots = (d.get("shots", []) as Array).duplicate()
	_shots.sort_custom(func(a: Dictionary, b: Dictionary) -> bool: return float(a.get("t_ms", 0)) < float(b.get("t_ms", 0)))
	_expect = d.get("expect", [])
	for e in _expect:
		_state.append({"done": false, "ok": false, "actual": null, "detail": "", "have": false, "acc": null, "base": null, "err": ""})
	for i in SEQ_FRAMES:
		_seq_times.append(duration_ms * float(i) / float(SEQ_FRAMES))


## T-95: setup.set, autoload properties set before the first scene loads
## (which level to start on). Returns what could not be set, in plain words.
func presets(tree: SceneTree) -> Array:
	var bad: Array = []
	var list: Variant = (demo.get("setup", {}) as Dictionary).get("set", [])
	if not (list is Array):
		return bad
	for p in list:
		# Relative to root: before the first frame the root is not "in the tree" for absolute paths.
		var node := tree.root.get_node_or_null(NodePath(str(p.get("path", "")).trim_prefix("/root/")))
		var prop := str(p.get("property", ""))
		if node == null or not (prop in node):
			bad.append("cannot set %s.%s" % [p.get("path", ""), prop])
			continue
		var v: Variant = p.get("value")
		var cur: Variant = node.get(prop)
		if cur is int and (v is float or v is int):
			v = int(v)
		node.set(prop, v)
	return bad


## The scene to load instead of the main scene, or "".
func scene() -> String:
	var s: Variant = (demo.get("setup", {}) as Dictionary).get("scene", "")
	return str(s) if s != null else ""


## Called once the game is in play. Places the player when the demo asks.
func start(player: Node, frame: int) -> void:
	_player = player
	_started = true
	var spawn: Variant = (demo.get("setup", {}) as Dictionary).get("spawn", null)
	if spawn is Array and player != null:
		var a: Array = spawn
		if player is Node2D and a.size() >= 2:
			(player as Node2D).global_position = Vector2(float(a[0]), float(a[1]))
		elif player is Node3D and a.size() >= 3:
			(player as Node3D).global_position = Vector3(float(a[0]), float(a[1]), float(a[2]))
		if "velocity" in player:
			player.set("velocity", Vector3.ZERO if player is Node3D else Vector2.ZERO)
	# Baselines for relative checks, read before any input.
	for i in _expect.size():
		if bool(_expect[i].get("relative", false)):
			var r := _read(_expect[i])
			# A subject that is not there yet takes its baseline when it first appears (see _value).
			_state[i].base = _num(r.value) if r.has("value") else null
	_emit.call({"event": "demo_start", "frame": frame, "inputs": _inputs.size(), "expect": _expect.size(), "duration_ms": duration_ms})


## One frame of the demo at demo time t_ms. Returns true when the demo is over.
func step(t_ms: float, frame: int) -> bool:
	if _finished:
		return true
	_frames += 1
	while _next_input < _inputs.size() and float(_inputs[_next_input].get("t_ms", 0)) <= t_ms:
		var ev: Dictionary = _inputs[_next_input]
		_next_input += 1
		if ev.has("key"):
			# T-95: a key by name, as a key event, so a contract need not know the change's action names.
			var code := OS.find_keycode_from_string(str(ev.key))
			var k := InputEventKey.new()
			k.keycode = code
			k.physical_keycode = code
			k.pressed = bool(ev.get("pressed", true))
			Input.parse_input_event(k)
			if k.pressed:
				_held_keys[code] = true
			else:
				_held_keys.erase(code)
			_emit.call({"event": "demo_input", "t_ms": snappedf(t_ms, 0.1), "frame": frame, "key": str(ev.key), "pressed": k.pressed})
			continue
		var action := str(ev.get("action", ""))
		if bool(ev.get("pressed", true)):
			_press.call(action)
			_held[action] = true
		else:
			_release.call(action)
			_held.erase(action)
		_emit.call({"event": "demo_input", "t_ms": snappedf(t_ms, 0.1), "frame": frame, "action": action, "pressed": bool(ev.get("pressed", true))})
	for i in _expect.size():
		_check(i, t_ms)
	_capture(t_ms, frame)
	return t_ms >= duration_ms


func _check(i: int, t_ms: float) -> void:
	var st: Dictionary = _state[i]
	if st.done:
		return
	var e: Dictionary = _expect[i]
	if e.has("t_ms"):
		if t_ms < float(e.t_ms):
			return
		var r := _value(i)
		if not r.has("value"):
			if t_ms < float(e.t_ms) + GRACE_MS and t_ms < duration_ms:
				st.err = str(r.get("error", "no value"))
				return
			_fail(i, "at %d ms: %s" % [int(e.t_ms), r.get("error", "no value")])
			return
		_judge(i, r.value, "at %d ms" % int(e.t_ms) if t_ms <= float(e.t_ms) + 20.0 else "at %d ms (first seen at %d ms)" % [int(e.t_ms), int(t_ms)])
		return
	var from := float(e.get("from_ms", 0))
	var to := float(e.get("to_ms", duration_ms))
	if t_ms < from:
		return
	var r := _value(i)
	if not r.has("value"):
		# Not there this frame (not spawned yet, or between respawns): skip it; judged on the frames that have it.
		st.err = str(r.get("error", "no value"))
		if t_ms >= to:
			if st.have:
				_judge(i, st.acc, "%s from %d to %d ms" % [str(e.get("reduce", "min")), int(from), int(to)])
			else:
				_fail(i, "from %d to %d ms: %s" % [int(from), int(to), st.err])
		return
	var v: Variant = _num(r.value)
	if not (v is float):
		_fail(i, "min and max need a number, got %s" % _show(v))
		return
	if not st.have:
		st.acc = v
		st.have = true
	elif str(e.get("reduce", "min")) == "max":
		st.acc = maxf(float(st.acc), v)
	else:
		st.acc = minf(float(st.acc), v)
	if t_ms >= to:
		_judge(i, st.acc, "%s from %d to %d ms" % [str(e.get("reduce", "min")), int(from), int(to)])


## The expectation's value now: a float, String or bool, minus the baseline
## for relative checks.
func _value(i: int) -> Dictionary:
	var e: Dictionary = _expect[i]
	var r := _read(e)
	if not r.has("value"):
		return r
	if bool(e.get("relative", false)):
		if _state[i].base == null:
			_state[i].base = _num(r.value)
		var base: Variant = _state[i].base
		var now: Variant = _num(r.value)
		if not (now is float) or not (base is float):
			return {"error": "relative checks need a number"}
		return {"value": float(now) - float(base)}
	return r


func _read(e: Dictionary) -> Dictionary:
	var subject := str(e.get("subject", "player"))
	if subject == "group":
		return {"value": float(_tree.get_nodes_in_group(StringName(str(e.get("group", "")))).size())}
	if subject == "text":
		return _read_text(str(e.get("pattern", "")))
	if subject == "children":
		var holder := _node_at(str(e.get("path", "")))
		if holder == null:
			return {"error": "node %s not found" % str(e.get("path", ""))}
		var shown := 0
		for c in holder.get_children():
			if _shown(c):
				shown += 1
		return {"value": float(shown)}
	var node: Node = null
	if subject == "first":
		node = _first(e)
		if node == null:
			return {"error": "no node matches %s" % JSON.stringify({"script": e.get("script", ""), "group": e.get("group", ""), "class": e.get("class", ""), "under": e.get("under", "")})}
		if e.has("path"):
			var child := node.get_node_or_null(NodePath(str(e.path)))
			if child == null:
				return {"error": "%s has no child %s" % [node.name, e.path]}
			node = child
	elif subject == "player":
		if (_player == null or not is_instance_valid(_player) or not _player.is_inside_tree()) and _refind.is_valid():
			_player = _refind.call()
		node = _player if _player != null and is_instance_valid(_player) and _player.is_inside_tree() else null
		if node == null:
			return {"error": "no player in the scene"}
	elif subject == "node":
		var path := str(e.get("path", ""))
		var scene_root: Node = _tree.current_scene
		if path.begins_with("/root/"):
			node = _tree.root.get_node_or_null(NodePath(path))
		elif scene_root != null:
			node = scene_root.get_node_or_null(NodePath(path))
		if node == null:
			return {"error": "node %s not found" % path}
	else:
		return {"error": "unknown subject %s" % subject}
	var prop := str(e.get("property", ""))
	if prop.is_empty():
		return {"error": "no property named"}
	var v: Variant = node.get_indexed(NodePath(prop))
	return _plain(v, prop)


## T-95: the first node in tree order that is in `group`, runs `script` (by
## resource path) or is a `class`; with `under`, only below that node (its
## direct children, or every descendant with `deep`).
func _first(e: Dictionary) -> Node:
	var group := str(e.get("group", ""))
	var script := str(e.get("script", ""))
	var cls := str(e.get("class", ""))
	var top: Node = _tree.root
	if e.has("under"):
		top = _node_at(str(e.under))
		if top == null:
			return null
	var deep := bool(e.get("deep", false)) or not e.has("under")
	var stack: Array[Node] = []
	var kids0 := top.get_children()
	for k in range(kids0.size() - 1, -1, -1):
		stack.append(kids0[k])
	while not stack.is_empty():
		var n: Node = stack.pop_back()
		var s: Variant = n.get_script()
		if (group != "" and n.is_in_group(StringName(group))) or (script != "" and s is Script and (s as Script).resource_path == script) or (cls != "" and n.is_class(cls)):
			return n
		if deep:
			var kids := n.get_children()
			for k in range(kids.size() - 1, -1, -1):
				stack.append(kids[k])
	return null


## T-95: a node path from the running scene, or absolute from /root/.
func _node_at(path: String) -> Node:
	if path.begins_with("/root/"):
		return _tree.root.get_node_or_null(NodePath(path))
	var scene_root: Node = _tree.current_scene
	return scene_root.get_node_or_null(NodePath(path)) if scene_root != null else null


## Shown to the player: visible all the way up (nodes that cannot hide count as shown).
func _shown(n: Node) -> bool:
	if n is CanvasItem:
		return (n as CanvasItem).is_visible_in_tree()
	if n is Node3D:
		return (n as Node3D).is_visible_in_tree()
	return true


## T-95: the first shown label whose text matches the pattern, in tree order.
## Its first capture group (else the whole match); a number when it reads as one.
func _read_text(pattern: String) -> Dictionary:
	var re := RegEx.create_from_string(pattern)
	if re == null or not re.is_valid():
		return {"error": "pattern %s is not a valid regular expression" % pattern}
	var stack: Array[Node] = [_tree.root]
	while not stack.is_empty():
		var n: Node = stack.pop_back()
		var kids := n.get_children()
		for k in range(kids.size() - 1, -1, -1):
			stack.append(kids[k])
		var text := ""
		if n is Label:
			text = (n as Label).text
		elif n is RichTextLabel:
			text = (n as RichTextLabel).get_parsed_text()
		elif n is Label3D:
			text = (n as Label3D).text
		else:
			continue
		if not _shown(n):
			continue
		var m := re.search(text)
		if m == null:
			continue
		var got := m.get_string(1) if m.get_group_count() >= 1 else m.get_string()
		if got.is_valid_float():
			return {"value": got.to_float()}
		return {"value": got}
	return {"error": "no shown text matches %s" % pattern}


## Numbers become float; text that holds a number ("Score: 3") counts as that
## number when the expectation compares to a number; vectors need a component.
func _plain(v: Variant, prop: String) -> Dictionary:
	match typeof(v):
		TYPE_INT, TYPE_FLOAT:
			return {"value": float(v)}
		TYPE_BOOL:
			return {"value": v}
		TYPE_STRING, TYPE_STRING_NAME:
			return {"value": str(v)}
		TYPE_NIL:
			return {"error": "property %s is missing or null" % prop}
		TYPE_VECTOR2, TYPE_VECTOR3, TYPE_VECTOR2I, TYPE_VECTOR3I:
			return {"error": "property %s is a vector: name a component, like %s:y" % [prop, prop]}
	return {"error": "property %s is not a number, text or true/false" % prop}


func _judge(i: int, actual: Variant, when: String) -> void:
	var e: Dictionary = _expect[i]
	var want: Variant = e.get("value")
	var op := str(e.get("op", "eq"))
	var a: Variant = actual
	# T-54b fix: true/false and numbers compare as 1/0 (a worker writing "eq 1" for a flag means true).
	if (want is float or want is int) and a is bool:
		a = 1.0 if a else 0.0
	elif want is bool and (a is float or a is int):
		a = absf(float(a)) > 0.001
	if (want is float or want is int) and a is String:
		var m := RegEx.create_from_string("-?\\d+(\\.\\d+)?").search(a)
		if m == null:
			_fail(i, "%s: %s holds no number" % [when, _show(a)])
			return
		a = m.get_string().to_float()
	var ok := false
	if (want is float or want is int) and a is float:
		var w := float(want)
		var tol := float(e.get("tolerance", 0.001))
		match op:
			"lt": ok = a < w
			"le": ok = a <= w + tol
			"gt": ok = a > w
			"ge": ok = a >= w - tol
			"eq": ok = absf(a - w) <= tol
			"ne": ok = absf(a - w) > tol
	elif (op == "eq" or op == "ne") and typeof(a) == typeof(want):
		ok = (a == want) == (op == "eq")
	else:
		_fail(i, "%s: cannot compare %s with %s using %s" % [when, _show(a), _show(want), op])
		return
	var st: Dictionary = _state[i]
	st.done = true
	st.ok = ok
	st.actual = a
	st.detail = "%s: %s%s %s %s" % [when, "change " if bool(e.get("relative", false)) else "", _show(a), op, _show(want)]


## A flag counts as 1 or 0 wherever a number is needed (min, max, relative).
func _num(v: Variant) -> Variant:
	return (1.0 if v else 0.0) if v is bool else v


func _fail(i: int, why: String) -> void:
	var st: Dictionary = _state[i]
	st.done = true
	st.ok = false
	st.detail = why


func _show(v: Variant) -> String:
	if v is float:
		return str(snappedf(v, 0.01))
	return JSON.stringify(v)


func _capture(t_ms: float, frame: int) -> void:
	while not _shots.is_empty() and t_ms >= float(_shots[0].get("t_ms", 0)):
		var s: Dictionary = _shots.pop_front()
		var img: Image = _grab.call()
		if img == null:
			continue
		var file := _out.path_join("demo-shot-%d.png" % (_shot_paths.size() + 1))
		if img.save_png(file) == OK:
			_shot_paths.append(file)
			_emit.call({"event": "demo_shot", "t_ms": snappedf(t_ms, 0.1), "frame": frame, "path": file, "label": str(s.get("label", ""))})
	while not _seq_times.is_empty() and t_ms >= _seq_times[0]:
		_seq_times.pop_front()
		var img: Image = _grab.call()
		if img != null:
			_seq_images.append(img)


## End of the demo: release held inputs, settle unfinished checks, save the
## contact sheet and demo-result.json. Returns the result.
func finish(t_ms: float) -> Dictionary:
	if not _finished:
		_finished = true
		for a in _held.keys():
			_release.call(str(a))
		_held.clear()
		for code in _held_keys.keys():
			var up := InputEventKey.new()
			up.keycode = code
			up.physical_keycode = code
			up.pressed = false
			Input.parse_input_event(up)
		_held_keys.clear()
		for i in _expect.size():
			var st: Dictionary = _state[i]
			if st.done:
				continue
			var e: Dictionary = _expect[i]
			if not e.has("t_ms") and st.have:
				_judge(i, st.acc, "%s up to %d ms" % [str(e.get("reduce", "min")), int(t_ms)])
			else:
				_fail(i, "never checked: the demo ended at %d ms%s" % [int(t_ms), (" (%s)" % st.err) if str(st.err) != "" else ""])
	var results: Array = []
	var passed := 0
	for i in _expect.size():
		var st: Dictionary = _state[i]
		if st.ok:
			passed += 1
		results.append({"index": i, "label": str(_expect[i].get("label", "")), "ok": st.ok, "detail": st.detail})
	var seq := _save_sequence()
	var result := {
		"ok": _started and passed == _expect.size(),
		"started": _started,
		"passed": passed,
		"failed": _expect.size() - passed,
		"results": results,
		"duration_ms": duration_ms,
		"frames": _frames,
		"shots": _shot_paths,
		"sequence": seq,
	}
	var f := FileAccess.open(_out.path_join("demo-result.json"), FileAccess.WRITE)
	if f != null:
		f.store_string(JSON.stringify(result, "  ") + "\n")
		f.close()
	return result


func _save_sequence() -> String:
	if _seq_images.is_empty():
		return ""
	var w := maxi(1, _seq_images[0].get_width() / 2)
	var h := maxi(1, _seq_images[0].get_height() / 2)
	var cols := mini(4, _seq_images.size())
	var rows := ceili(float(_seq_images.size()) / float(cols))
	var sheet := Image.create(w * cols, h * rows, false, Image.FORMAT_RGB8)
	for i in _seq_images.size():
		var img := _seq_images[i]
		img.resize(w, h, Image.INTERPOLATE_BILINEAR)
		sheet.blit_rect(img, Rect2i(0, 0, w, h), Vector2i((i % cols) * w, (i / cols) * h))
	var file := _out.path_join("demo-sequence.png")
	return file if sheet.save_png(file) == OK else ""
