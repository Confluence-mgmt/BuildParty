extends SceneTree
## UI-8 / AL-4: renders the Art Director's style frames from real library
## assets. Reads res://kitbash.json (one entry per style option), builds a
## small kitbash scene for each (3D: models on a ground plane under the
## option's light; 2D: sprites on a ground strip), waits a few frames and
## saves the viewport as a PNG. One Godot run renders every frame.
## Usage: godot --path <scratch> -s res://kitbash.gd

const SETTLE_FRAMES := 8

var _jobs: Array = []
var _i := 0
var _wait := 0
var _scene: Node = null
var _failed := 0


func _initialize() -> void:
	var f := FileAccess.open("res://kitbash.json", FileAccess.READ)
	if f == null:
		printerr("kitbash.gd: no res://kitbash.json")
		quit(2)
		return
	var parsed: Variant = JSON.parse_string(f.get_as_text())
	if typeof(parsed) != TYPE_ARRAY:
		printerr("kitbash.gd: kitbash.json is not a list")
		quit(2)
		return
	_jobs = parsed
	_start()


func _start() -> void:
	if _i >= _jobs.size():
		quit(1 if _failed > 0 else 0)
		return
	var job: Dictionary = _jobs[_i]
	_scene = _build_3d(job) if job.get("dim", "3d") == "3d" else _build_2d(job)
	root.add_child(_scene)
	_wait = SETTLE_FRAMES


func _process(_delta: float) -> bool:
	if _scene == null:
		return false
	_wait -= 1
	if _wait > 0:
		return false
	var job: Dictionary = _jobs[_i]
	var image := root.get_texture().get_image()
	var err := image.save_png(String(job["out"]))
	if err != OK:
		printerr("kitbash.gd: save_png failed with %d for %s" % [err, job["out"]])
		_failed += 1
	else:
		print("kitbash.gd: saved %s %dx%d with %d assets" % [job["out"], image.get_width(), image.get_height(), int(job.get("placed", 0))])
	_scene.queue_free()
	_scene = null
	_i += 1
	_start()
	return false


func _colour(job: Dictionary, key: String, fallback: Color) -> Color:
	var p: Dictionary = job.get("palette", {})
	return Color.html(String(p[key])) if p.has(key) else fallback


func _build_3d(job: Dictionary) -> Node3D:
	var scene := Node3D.new()
	var env := Environment.new()
	env.background_mode = Environment.BG_COLOR
	env.background_color = _colour(job, "bg", Color(0.15, 0.15, 0.2))
	env.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
	env.ambient_light_color = Color.WHITE.lerp(_colour(job, "light", Color.WHITE), 0.4)
	env.ambient_light_energy = float(job.get("ambient", 0.6))
	var we := WorldEnvironment.new()
	we.environment = env
	scene.add_child(we)

	var sun := DirectionalLight3D.new()
	sun.light_color = Color.WHITE.lerp(_colour(job, "light", Color.WHITE), 0.3)
	sun.light_energy = float(job.get("sun", 1.2))
	sun.rotation_degrees = Vector3(-50, -35, 0)
	sun.shadow_enabled = true
	scene.add_child(sun)

	var ground := MeshInstance3D.new()
	var plane := PlaneMesh.new()
	plane.size = Vector2(14, 14)
	ground.mesh = plane
	var gm := StandardMaterial3D.new()
	gm.albedo_color = _colour(job, "ground", Color(0.4, 0.5, 0.3))
	gm.roughness = 1.0
	ground.material_override = gm
	scene.add_child(ground)

	var items: Array = job.get("items", [])
	var n := items.size()
	var placed := 0
	for k in n:
		var item: Dictionary = items[k]
		var packed := load(String(item["res"])) as PackedScene
		if packed == null:
			printerr("kitbash.gd: cannot load %s" % item["res"])
			continue
		var node := packed.instantiate() as Node3D
		if node == null:
			continue
		var holder := Node3D.new()
		holder.add_child(node)
		scene.add_child(holder)
		# Fit each model to about 1.3 units and stand it on the ground, in an arc facing the camera.
		var box := _aabb(node, Transform3D.IDENTITY)
		var biggest: float = maxf(box.size.x, maxf(box.size.y, box.size.z))
		var s := 1.3 / biggest if biggest > 0.001 else 1.0
		node.scale = Vector3.ONE * s
		node.position = Vector3(-box.get_center().x * s, -box.position.y * s, -box.get_center().z * s)
		var t := 0.0 if n <= 1 else float(k) / float(n - 1)
		var spread := minf(4.6, 1.0 * float(n - 1))
		holder.position = Vector3(lerpf(-spread, spread, t), 0, -0.9 * float(k % 2))
		holder.rotation.y = 0.35 - 0.25 * float(k % 3)
		# The option's accent tints the first model, so each frame reads as its palette.
		if k == 0 and item.get("tint", false):
			_tint(node, _colour(job, "accent", Color.WHITE))
		placed += 1
	job["placed"] = placed

	var cam := Camera3D.new()
	cam.fov = 50
	scene.add_child(cam)
	cam.look_at_from_position(Vector3(0, 3.4, 8.0), Vector3(0, 0.5, -0.4), Vector3.UP)
	cam.current = true
	return scene


func _aabb(node: Node, xf: Transform3D) -> AABB:
	var out := AABB()
	var first := true
	var t := xf
	if node is Node3D:
		t = xf * (node as Node3D).transform
	if node is VisualInstance3D:
		var b := t * (node as VisualInstance3D).get_aabb()
		out = b
		first = false
	for c in node.get_children():
		var cb := _aabb(c, t)
		if cb.size != Vector3.ZERO:
			out = cb if first else out.merge(cb)
			first = false
	return out


func _tint(node: Node, colour: Color) -> void:
	if node is MeshInstance3D:
		var mi := node as MeshInstance3D
		var m := StandardMaterial3D.new()
		m.albedo_color = colour
		mi.material_override = m
	for c in node.get_children():
		_tint(c, colour)


func _build_2d(job: Dictionary) -> Node2D:
	var scene := Node2D.new()
	var size := Vector2(float(ProjectSettings.get_setting("display/window/size/viewport_width", 960)), float(ProjectSettings.get_setting("display/window/size/viewport_height", 540)))
	var bg := ColorRect.new()
	bg.color = _colour(job, "bg", Color(0.2, 0.3, 0.5))
	bg.size = size
	scene.add_child(bg)
	var ground_h := size.y * 0.22
	var strip := ColorRect.new()
	strip.color = _colour(job, "ground", Color(0.3, 0.5, 0.2))
	strip.position = Vector2(0, size.y - ground_h)
	strip.size = Vector2(size.x, ground_h)
	scene.add_child(strip)
	var pixel: bool = job.get("pixel", false)
	var items: Array = job.get("items", [])
	var placed := 0
	var tiles: Array = []
	var props: Array = []
	for item in items:
		var tex := load(String(item["res"])) as Texture2D
		if tex == null:
			printerr("kitbash.gd: cannot load %s" % item["res"])
			continue
		if item.get("tile", false):
			tiles.append(tex)
		else:
			props.append({"tex": tex, "hframes": int(item.get("hframes", 1))})
	# Tiles run along the ground; props stand on it, each scaled to about a fifth of the height.
	for tex in tiles:
		var w := ground_h * float(tex.get_width()) / maxf(1.0, float(tex.get_height()))
		var x := 0.0
		while x < size.x:
			var s := Sprite2D.new()
			s.texture = tex
			s.centered = false
			s.scale = Vector2.ONE * (ground_h / maxf(1.0, float(tex.get_height())))
			s.position = Vector2(x, size.y - ground_h)
			if pixel:
				s.texture_filter = CanvasItem.TEXTURE_FILTER_NEAREST
			scene.add_child(s)
			x += w
		placed += 1
	var n := props.size()
	for k in n:
		var tex: Texture2D = props[k]["tex"]
		var target := size.y * 0.2
		var s := Sprite2D.new()
		s.texture = tex
		s.hframes = maxi(1, int(props[k]["hframes"]))
		var h := float(tex.get_height())
		var sc := target / maxf(1.0, h)
		s.scale = Vector2.ONE * sc
		s.position = Vector2(size.x * (float(k) + 1.0) / (float(n) + 1.0), size.y - ground_h - h * sc * 0.5)
		if pixel:
			s.texture_filter = CanvasItem.TEXTURE_FILTER_NEAREST
		if k == 0:
			s.modulate = _colour(job, "accent", Color.WHITE).lerp(Color.WHITE, 0.5)
		scene.add_child(s)
		placed += 1
	job["placed"] = placed
	return scene
