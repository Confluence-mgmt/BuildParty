extends RefCounted
## What a hidden verifier (check.gd) may use: start the game, wait game time,
## press input actions, find nodes, read labels, record expectations (T-54).
## Time is fixed frames (30 fps, --fixed-fps), so runs repeat exactly.

var tree: SceneTree
var fps := 30
var frame := 0
var emit: Callable
var results: Array[Dictionary] = []


func _init(t: SceneTree, f: int) -> void:
	tree = t
	fps = f


## Load the main scene (or `path`) as the current scene, wait `settle` frames.
func start(path: String = "", settle: int = 3) -> Node:
	if path.is_empty():
		path = str(ProjectSettings.get_setting("application/run/main_scene", ""))
	var packed := load(path) as PackedScene
	if packed == null:
		expect("the scene %s loads" % path, false, "cannot load it")
		return null
	if tree.current_scene != null:
		tree.current_scene.queue_free()
	var scene := packed.instantiate()
	tree.root.add_child(scene)
	tree.current_scene = scene
	await frames(settle)
	return tree.current_scene


## Wait n rendered frames (1/30 s of game time each, with --fixed-fps 30;
## physics may tick more than once per frame).
func frames(n: int) -> void:
	for i in maxi(1, n):
		await tree.process_frame


func seconds(s: float) -> void:
	await frames(maxi(1, int(round(s * fps))))


## Press an input action: Input's action state plus the action's bound keys
## (some kits poll keys, not actions).
func press(action: String) -> void:
	_send(action, true)


func release(action: String) -> void:
	_send(action, false)


func hold(action: String, s: float) -> void:
	press(action)
	await seconds(s)
	release(action)


## Press or release a key by keycode (KEY_SHIFT, KEY_Z): for tasks that name a key.
func key(code: int, pressed: bool) -> void:
	var k := InputEventKey.new()
	k.keycode = code as Key
	k.physical_keycode = code as Key
	k.pressed = pressed
	Input.parse_input_event(k)


func tap_key(code: int, s: float = 0.1) -> void:
	key(code, true)
	await seconds(s)
	key(code, false)


## Press an action for one short tap (a turn-based step).
func tap(action: String, s: float = 0.1) -> void:
	await hold(action, s)
	await frames(2)


## The number in the first visible text matching `pattern` (group 1, else the
## first number in it), or NAN when there is none.
func number_in(pattern: String) -> float:
	var re := RegEx.create_from_string(pattern)
	for t in texts():
		var m := re.search(t)
		if m == null:
			continue
		var s := m.get_string(1) if m.get_group_count() >= 1 and not m.get_string(1).is_empty() else m.get_string()
		var n := RegEx.create_from_string("-?\\d+(\\.\\d+)?").search(s)
		if n != null:
			return n.get_string().to_float()
	return NAN


## Nodes whose name starts with `prefix` (the kits name level things coin_5_7).
func named(prefix: String, from: Node = null) -> Array[Node]:
	return find_all(func(n: Node) -> bool: return String(n.name).begins_with(prefix), from if from != null else scene())


func _send(action: String, pressed: bool) -> void:
	if not InputMap.has_action(action):
		expect("the input action %s exists" % action, false, "no such action in the input map")
		return
	if pressed:
		Input.action_press(action)
	else:
		Input.action_release(action)
	var a := InputEventAction.new()
	a.action = action
	a.pressed = pressed
	Input.parse_input_event(a)
	for ev in InputMap.action_get_events(action):
		if ev is InputEventKey:
			var k := (ev as InputEventKey).duplicate() as InputEventKey
			k.pressed = pressed
			if k.keycode == KEY_NONE and k.physical_keycode != KEY_NONE:
				k.keycode = k.physical_keycode
			Input.parse_input_event(k)


func scene() -> Node:
	return tree.current_scene


## The first node in group "player" (the playtester's rule), or null.
func player() -> Node:
	var ps := tree.get_nodes_in_group("player")
	return ps[0] if ps.size() > 0 else null


## Wait (up to `max_s` game seconds) until a node in group "player" exists:
## the open-world kit builds its terrain first.
func wait_player(max_s: float = 15.0) -> Node:
	var n := 0
	while player() == null and n < int(max_s * fps):
		await frames(1)
		n += 1
	return player()


func node(path: String) -> Node:
	if path.begins_with("/root/"):
		return tree.root.get_node_or_null(NodePath(path))
	return scene().get_node_or_null(NodePath(path)) if scene() != null else null


## Every node under `from` (default: the whole tree) for which `keep` is true.
func find_all(keep: Callable, from: Node = null) -> Array[Node]:
	var out: Array[Node] = []
	var stack: Array[Node] = [from if from != null else tree.root]
	while not stack.is_empty():
		var n: Node = stack.pop_back()
		if keep.call(n):
			out.append(n)
		for c in n.get_children():
			stack.append(c)
	return out


func in_group(group: String) -> Array[Node]:
	var out: Array[Node] = []
	for n in tree.get_nodes_in_group(StringName(group)):
		out.append(n)
	return out


## Text of every visible Label, RichTextLabel, Button and Label3D.
func texts() -> Array[String]:
	var out: Array[String] = []
	for n in find_all(func(n: Node) -> bool: return n is Label or n is RichTextLabel or n is Button or n is Label3D):
		if n is CanvasItem and not (n as CanvasItem).is_visible_in_tree():
			continue
		if n is Node3D and not (n as Node3D).is_visible_in_tree():
			continue
		var t: String = n.get_parsed_text() if n is RichTextLabel else str(n.get("text"))
		if not t.strip_edges().is_empty():
			out.append(t)
	return out


## The first visible text matching a regex, or "".
func text_matching(pattern: String) -> String:
	var re := RegEx.create_from_string(pattern)
	for t in texts():
		if re.search(t) != null:
			return t
	return ""


## Record one expectation. Every check.gd must record at least one.
func expect(label: String, ok: bool, detail: Variant = "") -> void:
	var r := {"label": label, "ok": ok, "detail": str(detail), "t_ms": int(frame * 1000.0 / fps)}
	results.append(r)
	if emit.is_valid():
		var e := r.duplicate()
		e["event"] = "expect"
		emit.call(e)


func summary() -> Dictionary:
	var failed := 0
	for r in results:
		if not r.ok:
			failed += 1
	return {"passed": results.size() - failed, "failed": failed, "results": results}
