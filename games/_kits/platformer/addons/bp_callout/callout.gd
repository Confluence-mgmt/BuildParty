extends Node
## Call-outs (T-21): "that's not how I imagined it". Point at a thing in the
## live world and say what's wrong; the client shell shows the call-out sheet.
##
##   desktop: press C (or the `bp_callout` action) to enter call-out mode,
##            then click the thing. Esc or C again leaves the mode.
##   touch:   long-press (0.6 s, holding still) anywhere the game does not use,
##            then tap the thing.
##
## A pick asks the physics first (a point query in 2D, a ray from the camera
## in 3D, areas and bodies), then the nearest node with a `bp_id` meta on
## screen (kits tag every pointable node, T-19). The call-out carries the
## node's bp_id, its scene and script files, the world position, where on the
## screen it was (a marker), and a JPEG screenshot. It goes to:
##   web:      the page around the game (window.parent.postMessage, same origin
##             only), a `bp-callout` window event and BroadcastChannel
##             "bp-callout" (a party tab of the same site), window.bpLastCallout
##   desktop:  --callout-ws=ws://host:port (a WebSocket text message to the
##             desktop shell) and/or --callout-out=<file> (JSON, for CI)
## Scripted (CI): --callout-object=<bp_id> calls out that node once the world
## is up; --callout-quit then quits.
##
## Source of truth: games/_shared/callout/. Kits carry a copy in
## addons/bp_callout/ (scripts/game/sync_callout.py).

signal picked(callout: Dictionary)
signal mode_changed(active: bool)

const LONG_PRESS_SEC := 0.6
const LONG_PRESS_SLOP_PX := 18.0
const PICK_RADIUS_PX := 56.0
const SHOT_MAX_WIDTH := 640
const SHOT_QUALITY := 0.8
const RAY_LENGTH := 2000.0

var active := false
## The last call-out sent (for tests and the HUD).
var last: Dictionary = {}

var _press_index := -1
var _press_at := 0.0
var _press_pos := Vector2.ZERO
var _hint: CanvasLayer
var _args := {}
var _ws: WebSocketPeer
var _ws_queue: Array[String] = []
var _scripted := ""
var _scripted_frames := 0


func _ready() -> void:
	name = "Callout"
	process_mode = Node.PROCESS_MODE_ALWAYS
	_args = parse_args(OS.get_cmdline_user_args())
	_scripted = String(_args.get("callout-object", ""))
	_build_hint()


## `--key=value` user args (after `--`) as a Dictionary; a bare flag is "".
static func parse_args(args: PackedStringArray) -> Dictionary:
	var out := {}
	for a in args:
		if not a.begins_with("--"):
			continue
		var body := a.substr(2)
		var eq := body.find("=")
		if eq < 0:
			out[body] = ""
		else:
			out[body.substr(0, eq)] = body.substr(eq + 1)
	return out


func set_active(on: bool) -> void:
	if active == on:
		return
	active = on
	if _hint:
		_hint.visible = on
	mode_changed.emit(on)


func _unhandled_input(event: InputEvent) -> void:
	if event is InputEventKey and event.pressed and not event.echo:
		var k := event as InputEventKey
		if k.physical_keycode == KEY_C or (InputMap.has_action(&"bp_callout") and event.is_action(&"bp_callout")):
			set_active(not active)
			get_viewport().set_input_as_handled()
			return
		if k.physical_keycode == KEY_ESCAPE and active:
			set_active(false)
			get_viewport().set_input_as_handled()
			return
	if event is InputEventMouseButton and event.pressed and active and event.button_index == MOUSE_BUTTON_LEFT:
		call_out_at(event.position)
		set_active(false)
		get_viewport().set_input_as_handled()
		return
	if event is InputEventScreenTouch:
		var t := event as InputEventScreenTouch
		if t.pressed:
			_press_index = t.index
			_press_at = Time.get_ticks_msec() / 1000.0
			_press_pos = t.position
		elif t.index == _press_index:
			_press_index = -1
			if active:
				call_out_at(t.position)
				set_active(false)
				get_viewport().set_input_as_handled()
	elif event is InputEventScreenDrag and event.index == _press_index:
		if event.position.distance_to(_press_pos) > LONG_PRESS_SLOP_PX:
			_press_index = -1


func _process(_delta: float) -> void:
	# Long-press: a finger held still enters call-out mode; the next tap picks.
	if _press_index >= 0 and not active and Time.get_ticks_msec() / 1000.0 - _press_at >= LONG_PRESS_SEC:
		_press_index = -1
		set_active(true)
	if not _scripted.is_empty():
		_scripted_frames += 1
		if _scripted_frames > 30:  # let the world build and draw first
			_run_scripted()
	_poll_ws()


## The thing at a screen position: {"node", "bp_id", "world_pos" (Vector3),
## "screen" (Vector2)}; "node" is null when nothing tagged is near.
func pick_at(screen_pos: Vector2) -> Dictionary:
	var vp := get_viewport()
	var out := {"node": null, "bp_id": "", "world_pos": Vector3.ZERO, "screen": screen_pos}
	var cam := vp.get_camera_3d()
	if cam:
		var from := cam.project_ray_origin(screen_pos)
		var to := from + cam.project_ray_normal(screen_pos) * RAY_LENGTH
		out.world_pos = cam.project_position(screen_pos, 10.0)
		var space := vp.world_3d.direct_space_state if vp.world_3d else null
		if space:
			var q := PhysicsRayQueryParameters3D.create(from, to)
			q.collide_with_areas = true
			q.collide_with_bodies = true
			var hit := space.intersect_ray(q)
			if hit:
				out.world_pos = hit.position
				var tagged := tagged_ancestor(hit.collider)
				if tagged:
					out.node = tagged
	else:
		var world := vp.get_canvas_transform().affine_inverse() * screen_pos
		out.world_pos = Vector3(world.x, world.y, 0.0)
		var space2 := vp.world_2d.direct_space_state if vp.world_2d else null
		if space2:
			var q2 := PhysicsPointQueryParameters2D.new()
			q2.position = world
			q2.collide_with_areas = true
			q2.collide_with_bodies = true
			for hit in space2.intersect_point(q2, 16):
				var tagged2 := tagged_ancestor(hit.collider)
				if tagged2:
					out.node = tagged2
					break
	if out.node == null:
		out.node = nearest_on_screen(screen_pos, PICK_RADIUS_PX)
		if out.node is Node3D:
			out.world_pos = (out.node as Node3D).global_position
		elif out.node is Node2D:
			var p := (out.node as Node2D).global_position
			out.world_pos = Vector3(p.x, p.y, 0.0)
	if out.node:
		out.bp_id = String(out.node.get_meta(&"bp_id"))
	return out


## The node itself or its nearest ancestor with a `bp_id` meta.
static func tagged_ancestor(n: Object) -> Node:
	var node := n as Node
	while node:
		if node.has_meta(&"bp_id"):
			return node
		node = node.get_parent()
	return null


## Every node with a `bp_id` meta under `root` (default: the scene tree root).
func tagged_nodes(root: Node = null) -> Array[Node]:
	var out: Array[Node] = []
	var stack: Array[Node] = [root if root else get_tree().root]
	while not stack.is_empty():
		var n: Node = stack.pop_back()
		if n.has_meta(&"bp_id"):
			out.append(n)
		stack.append_array(n.get_children())
	return out


## Where a tagged node is on screen, or null when it is off screen or behind the camera.
func screen_pos_of(n: Node) -> Variant:
	var vp := get_viewport()
	var rect := vp.get_visible_rect()
	var p: Vector2
	if n is Node3D:
		var cam := vp.get_camera_3d()
		if cam == null or cam.is_position_behind((n as Node3D).global_position):
			return null
		p = cam.unproject_position((n as Node3D).global_position)
	elif n is CanvasItem:
		if not (n as CanvasItem).is_visible_in_tree():
			return null
		p = (n as CanvasItem).get_global_transform_with_canvas().origin
	else:
		return null
	return p if rect.grow(PICK_RADIUS_PX).has_point(p) else null


func nearest_on_screen(screen_pos: Vector2, radius: float) -> Node:
	var best: Node = null
	var best_d := radius
	for n in tagged_nodes():
		var p = screen_pos_of(n)
		if p == null:
			continue
		var d := screen_pos.distance_to(p)
		if d <= best_d:
			best_d = d
			best = n
	return best


## The party world this build plays in: on the web, the `server` the shell put
## in the page link (the shell drops call-outs from another party's world).
func world_url() -> String:
	if OS.has_feature("web"):
		var v: Variant = JavaScriptBridge.eval("(function(k){var h=new URLSearchParams(location.hash.slice(1));return h.has(k)?h.get(k):(new URLSearchParams(location.search).get(k)||'')})('server')", true)
		return String(v).substr(0, 2048) if v != null else ""
	return ""


## Pick, capture and send. Returns the call-out (also emitted as `picked`).
func call_out_at(screen_pos: Vector2) -> Dictionary:
	var hit := pick_at(screen_pos)
	var size := get_viewport().get_visible_rect().size
	var msg := {
		"type": "bp-callout",
		"v": 1,
		"game": String(ProjectSettings.get_setting("application/config/name", "")),
		"pos": {"x": hit.world_pos.x, "y": hit.world_pos.y, "z": hit.world_pos.z},
		"marker": {
			"x": clampf(screen_pos.x / maxf(size.x, 1.0), 0.0, 1.0),
			"y": clampf(screen_pos.y / maxf(size.y, 1.0), 0.0, 1.0),
		},
	}
	var world := world_url()
	if not world.is_empty():
		msg.world = world
	var node: Node = hit.node
	if node:
		msg.objectId = hit.bp_id
		msg.label = String(node.name).substr(0, 200)
		var scene := owner_scene(node)
		if not scene.is_empty():
			msg.scene = scene
		var script: Script = node.get_script()
		if script and not script.resource_path.is_empty():
			msg.script = script.resource_path
	var shot := screenshot_data_url()
	if not shot.is_empty():
		msg.screenshot = shot
	last = msg
	send(msg)
	picked.emit(msg)
	return msg


## The scene file the node came from: its own, else its nearest owner's.
static func owner_scene(n: Node) -> String:
	var node := n
	while node:
		if not node.scene_file_path.is_empty():
			return node.scene_file_path
		node = node.owner
	return ""


## The current frame as a JPEG data URL, at most SHOT_MAX_WIDTH wide; "" when
## nothing is drawn (a headless run).
func screenshot_data_url() -> String:
	if DisplayServer.get_name() == "headless":
		return ""
	var tex := get_viewport().get_texture()
	if tex == null:
		return ""
	var img := tex.get_image()
	if img == null or img.is_empty():
		return ""
	if img.get_width() > SHOT_MAX_WIDTH:
		var h := int(round(img.get_height() * float(SHOT_MAX_WIDTH) / img.get_width()))
		img.resize(SHOT_MAX_WIDTH, maxi(h, 1), Image.INTERPOLATE_BILINEAR)
	img.convert(Image.FORMAT_RGB8)
	var jpg := img.save_jpg_to_buffer(SHOT_QUALITY)
	if jpg.is_empty():
		return ""
	return "data:image/jpeg;base64," + Marshalls.raw_to_base64(jpg)


func send(msg: Dictionary) -> void:
	var text := JSON.stringify(msg)
	if OS.has_feature("web"):
		JavaScriptBridge.eval(
			"(function(m){try{window.bpLastCallout=m;window.dispatchEvent(new CustomEvent('bp-callout',{detail:m}));"
			+ "if(window.parent&&window.parent!==window){window.parent.postMessage(m,window.location.origin);}"
			+ "if(window.opener&&window.opener!==window){window.opener.postMessage(m,window.location.origin);}"
			+ "if(window.BroadcastChannel){var c=new BroadcastChannel('bp-callout');c.postMessage(m);c.close();}"
			+ "}catch(e){console.error('call-out',e);}})(" + text + ");",
			true
		)
		return
	var out := String(_args.get("callout-out", ""))
	if not out.is_empty():
		var f := FileAccess.open(out, FileAccess.WRITE)
		if f:
			f.store_string(text)
			f.close()
	var ws_url := String(_args.get("callout-ws", ""))
	if not ws_url.is_empty():
		if _ws == null:
			_ws = WebSocketPeer.new()
			_ws.outbound_buffer_size = 4 * 1024 * 1024
			_ws.connect_to_url(ws_url)
		_ws_queue.append(text)
	print("BP_CALLOUT %s %s" % [msg.get("objectId", "-"), "with screenshot" if msg.has("screenshot") else "no screenshot"])


func _poll_ws() -> void:
	if _ws == null:
		return
	_ws.poll()
	if _ws.get_ready_state() == WebSocketPeer.STATE_OPEN:
		while not _ws_queue.is_empty():
			_ws.send_text(_ws_queue.pop_front())
	elif _ws.get_ready_state() == WebSocketPeer.STATE_CLOSED:
		_ws = null


func _run_scripted() -> void:
	var target: Node = null
	for n in tagged_nodes():
		if String(n.get_meta(&"bp_id")) == _scripted:
			target = n
			break
	if target == null:
		if _scripted_frames > 600:
			push_error("call-out: no node with bp_id %s" % _scripted)
			_scripted = ""
			if _args.has("callout-quit"):
				get_tree().quit(1)
		return
	var p = screen_pos_of(target)
	if p == null:
		return  # not on screen yet
	_scripted = ""
	await RenderingServer.frame_post_draw
	call_out_at(p)
	if _args.has("callout-quit"):
		get_tree().quit(0)


func _build_hint() -> void:
	_hint = CanvasLayer.new()
	_hint.layer = 100
	_hint.visible = false
	var label := Label.new()
	label.text = "Call-out: tap or click what's wrong (Esc to cancel)"
	label.add_theme_color_override(&"font_color", Color(1, 0.9, 0.3))
	label.add_theme_color_override(&"font_outline_color", Color.BLACK)
	label.add_theme_constant_override(&"outline_size", 6)
	label.position = Vector2(12, 12)
	_hint.add_child(label)
	add_child(_hint)
