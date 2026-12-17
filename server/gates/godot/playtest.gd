extends SceneTree
## BuildParty playtester (T-07). Loads the game's main scene, plays it for a
## fixed span of game time with scripted then seeded random input, and prints
## one `BP_PLAYTEST {json}` line per event for server/gates/src/playtest.ts.
##
## godot --path <game> --fixed-fps 30 -s res://addons/buildparty_ci/playtest.gd \
##   -- --out=/abs/dir --seconds=10 --seed=1 [--shots=3] [--frames=8]
##
## Probes follow the agent-playtesting skill (.claude/skills/agent-playtesting):
## a probe BEFORE and AFTER each action, stamped with frame numbers, and only a
## measured change counts as motion. The gates copy this file into the game's
## addons/buildparty_ci/ (ignored by the harness diff), so it never ships.

const TAG := "BP_PLAYTEST "
const BOOT_SECONDS := 1.0
const WINDOW := 0.5
const GAP := 0.2
const MAX_ACTIONS := 6
const RANDOM_EVERY := 0.25
const MOVE_WORDS := ["move", "walk", "run", "left", "right", "up", "down", "forward", "back", "strafe", "jump", "turn"]

var _out := ""
var _seconds := 10.0
var _shots := 3
var _frames := 8
var _rng := RandomNumberGenerator.new()

var _t := 0.0
var _frame := 0
var _start_usec := 0
var _next_tick := 0.25
var _done := false
var _no_render := false

var _player: Node = null
var _prev: Variant = null
var _actions: Array[String] = []
var _random_actions: Array[String] = []

# Probe plan: a list of windows {name, action, from, to}; displacement summed per window.
var _windows: Array[Dictionary] = []
var _sums: Dictionary = {}
var _pressed := ""
var _probe_end := 0.0
var _shot_times: Array[float] = []
var _seq_times: Array[float] = []
var _seq_images: Array[Image] = []
var _next_random := 0.0
var _random_held := ""


func _initialize() -> void:
	for arg in OS.get_cmdline_user_args():
		if arg.begins_with("--out="):
			_out = arg.substr(6)
		elif arg.begins_with("--seconds="):
			_seconds = maxf(2.0, arg.substr(10).to_float())
		elif arg.begins_with("--seed="):
			_rng.seed = arg.substr(7).to_int()
		elif arg.begins_with("--shots="):
			_shots = clampi(arg.substr(8).to_int(), 1, 6)
		elif arg.begins_with("--frames="):
			_frames = clampi(arg.substr(9).to_int(), 0, 16)
	if _out.is_empty():
		printerr("playtest.gd: pass -- --out=/abs/dir")
		quit(2)
		return
	seed(_rng.seed)
	_no_render = DisplayServer.get_name() == "headless"
	var path: String = ProjectSettings.get_setting("application/run/main_scene", "")
	var packed := load(path) as PackedScene
	if packed == null:
		_emit({"event": "error", "message": "cannot load main scene '%s'" % path})
		quit(3)
		return
	root.add_child(packed.instantiate())
	_start_usec = Time.get_ticks_usec()
	_emit({"event": "start", "scene": path, "seconds": _seconds, "seed": _rng.seed, "render": not _no_render})


func _process(delta: float) -> bool:
	if _done:
		return false
	_t += delta
	_frame += 1
	if _frame == 2:
		_setup()
	if _frame >= 2:
		_measure()
		_drive()
		_capture()
	if _t >= _next_tick:
		_emit({"event": "tick", "t": snappedf(_t, 0.01), "frame": _frame})
		_next_tick += 0.25
	if _t >= _seconds:
		_finish()
	return false


## Find the player and the movement actions, and lay out the probe windows.
func _setup() -> void:
	_player = _find_player()
	for a in InputMap.get_actions():
		var name := String(a)
		if name.begins_with("ui_") or name.begins_with("spatial_editor"):
			continue
		for w in MOVE_WORDS:
			if name.to_lower().contains(w):
				_actions.append(name)
				break
	if _actions.is_empty():
		for name in ["ui_right", "ui_left", "ui_up", "ui_down"]:
			if InputMap.has_action(name):
				_actions.append(name)
	_actions = _actions.slice(0, MAX_ACTIONS)
	_random_actions = _actions.duplicate()
	for name in ["ui_accept", "jump", "fire", "shoot", "attack", "interact"]:
		if InputMap.has_action(name) and not _random_actions.has(name):
			_random_actions.append(name)

	var at := BOOT_SECONDS
	_windows.append({"name": "baseline", "action": "", "from": at, "to": at + WINDOW})
	at += WINDOW + GAP
	for a in _actions:
		_windows.append({"name": a, "action": a, "from": at, "to": at + WINDOW})
		at += WINDOW + GAP
	_probe_end = at
	_next_random = _probe_end
	for w in _windows:
		_sums[w.name] = _zero()

	for i in _shots:
		_shot_times.append(BOOT_SECONDS if i == 0 else BOOT_SECONDS + (_seconds - BOOT_SECONDS - 0.2) * float(i) / float(maxi(1, _shots - 1)))
	var seq_span := maxf(_probe_end - BOOT_SECONDS, 1.0)
	for i in _frames:
		_seq_times.append(BOOT_SECONDS + seq_span * float(i) / float(maxi(1, _frames)))
	_emit({
		"event": "setup",
		"player": "" if _player == null else str(_player.get_path()),
		"player_kind": "" if _player == null else _player.get_class(),
		"actions": _actions,
		"random_actions": _random_actions,
	})


func _find_player() -> Node:
	for n in get_nodes_in_group("player"):
		if n is Node2D or n is Node3D:
			return n
	return _search(root)


func _search(n: Node) -> Node:
	if (n is Node2D or n is Node3D) and String(n.name).to_lower().begins_with("player"):
		return n
	for c in n.get_children():
		var found := _search(c)
		if found != null:
			return found
	return null


func _pos() -> Variant:
	if _player == null or not is_instance_valid(_player) or not _player.is_inside_tree():
		return null
	if _player is Node2D:
		return (_player as Node2D).global_position
	return (_player as Node3D).global_position


func _zero() -> Variant:
	return Vector3.ZERO if _player is Node3D else Vector2.ZERO


## Sum the player's frame-to-frame motion inside each window. Jumps larger than a
## teleport limit (screen wrap, respawn) are left out.
func _measure() -> void:
	var p: Variant = _pos()
	if p == null:
		_prev = null
		return
	if _prev != null:
		var d: Variant = p - _prev
		var limit := 100.0 if _player is Node2D else 5.0
		if d.length() <= limit:
			for w in _windows:
				if _t > w.from and _t <= w.to:
					_sums[w.name] += d
	_prev = p


func _drive() -> void:
	if _t < _probe_end:
		var want := ""
		for w in _windows:
			if w.action != "" and _t >= w.from and _t < w.to:
				want = w.action
		if want != _pressed:
			if _pressed != "":
				Input.action_release(_pressed)
			if want != "":
				Input.action_press(want)
				_emit({"event": "input", "t": snappedf(_t, 0.01), "frame": _frame, "press": want})
			_pressed = want
		return
	if _pressed != "":
		Input.action_release(_pressed)
		_pressed = ""
	if _random_actions.is_empty() or _t < _next_random:
		return
	_next_random += RANDOM_EVERY
	if _random_held != "":
		Input.action_release(_random_held)
		_random_held = ""
	if _rng.randf() < 0.75:
		_random_held = _random_actions[_rng.randi_range(0, _random_actions.size() - 1)]
		Input.action_press(_random_held)


func _capture() -> void:
	if _no_render:
		return
	while not _shot_times.is_empty() and _t >= _shot_times[0]:
		_shot_times.pop_front()
		var file := _out.path_join("shot-%d.png" % (_shots - _shot_times.size()))
		var img := _grab()
		if img != null and img.save_png(file) == OK:
			_emit({"event": "shot", "t": snappedf(_t, 0.01), "frame": _frame, "path": file})
	while not _seq_times.is_empty() and _t >= _seq_times[0]:
		_seq_times.pop_front()
		var img := _grab()
		if img != null:
			_seq_images.append(img)


func _grab() -> Image:
	var tex := root.get_texture()
	if tex == null:
		return null
	var img := tex.get_image()
	if img == null or img.is_empty():
		return null
	img.convert(Image.FORMAT_RGB8)
	return img


## Lay the frame sequence out as one contact sheet (4 per row, half size).
func _save_sequence() -> void:
	if _seq_images.is_empty():
		return
	var w := maxi(1, _seq_images[0].get_width() / 2)
	var h := maxi(1, _seq_images[0].get_height() / 2)
	var cols := mini(4, _seq_images.size())
	var rows := ceili(float(_seq_images.size()) / float(cols))
	var sheet := Image.create(w * cols, h * rows, false, Image.FORMAT_RGB8)
	for i in _seq_images.size():
		var img := _seq_images[i]
		img.resize(w, h, Image.INTERPOLATE_BILINEAR)
		sheet.blit_rect(img, Rect2i(0, 0, w, h), Vector2i((i % cols) * w, (i / cols) * h))
	var file := _out.path_join("sequence.png")
	if sheet.save_png(file) == OK:
		_emit({"event": "sequence", "path": file, "frames": _seq_images.size()})


func _finish() -> void:
	_done = true
	if _pressed != "":
		Input.action_release(_pressed)
	if _random_held != "":
		Input.action_release(_random_held)
	_save_sequence()
	var probes := []
	for w in _windows:
		var v: Variant = _sums.get(w.name, Vector2.ZERO)
		probes.append({"name": w.name, "action": w.action, "seconds": WINDOW, "moved": _vec(v), "distance": snappedf(v.length(), 0.001)})
	var real := float(Time.get_ticks_usec() - _start_usec) / 1000000.0
	_emit({
		"event": "end",
		"t": snappedf(_t, 0.01),
		"frame": _frame,
		"real_seconds": snappedf(real, 0.01),
		"fps": snappedf(_frame / maxf(real, 0.001), 0.1),
		"player": "" if _player == null else str(_player.get_path()),
		"player_kind": "" if _player == null else _player.get_class(),
		"probes": probes,
	})
	quit(0)


func _vec(v: Variant) -> Array:
	if v is Vector3:
		return [snappedf(v.x, 0.001), snappedf(v.y, 0.001), snappedf(v.z, 0.001)]
	return [snappedf(v.x, 0.001), snappedf(v.y, 0.001)]


## Runs on every exit through quit(), including a game's own get_tree().quit():
## the frame and time this process really reached, and whether the playtester's
## own _finish() ran. The gates require finished, and the end line to match.
func _finalize() -> void:
	_emit({"event": "final", "t": snappedf(_t, 0.01), "frame": _frame, "finished": _done})


func _emit(d: Dictionary) -> void:
	print(TAG + JSON.stringify(d))
