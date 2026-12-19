extends SceneTree
## BuildParty playtester (T-07). Loads the game's main scene, plays it for a
## fixed span of game time with scripted then seeded random input, and prints
## one `BP_PLAYTEST {json}` line per event for server/gates/src/playtest.ts.
##
## godot --path <game> --fixed-fps 30 -s res://addons/buildparty_ci/playtest.gd \
##   -- --out=/abs/dir --seconds=10 --seed=1 [--shots=3] [--frames=8]
##   [--demo=/abs/demo.json]
##
## With --demo (T-08c) it replays a worker-written input demo instead of the
## probes and random input: demo.gd (games/_shared/demo, copied next to this
## file by the gates) presses the demo's inputs on fixed frames, checks its
## expectations, shoots its marked frames and prints `demo_*` events. The run
## ends when the demo does.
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
## Menus before the game: while no player exists, press a "start" button (its
## label holds one of the MENU_GO words, as whole words, and none of the
## MENU_AVOID words), up to MENU_MAX times, MENU_EVERY seconds apart. Other
## buttons (Pause, Restart, Leave...) are never pressed. Kits open on a title
## menu (and sometimes a character select), so without this every playtest
## stayed on the menu and the reviewer never saw the game.
const MENU_MAX := 4
const MENU_EVERY := 0.5
const MENU_DEADLINE := 3.0  # seconds of game time spent on menus at most
## A game with no start menu may still spawn its player late: the open-world
## kit builds its terrain for 1 to 2 s, then spawns the hero into its empty
## "Players" container (T-54d). Until a sure player exists (see _find_player),
## wait for one, up to PLAYER_WAIT seconds of game time, then set up with
## whatever is found (maybe nothing: movement is then skipped, not failed).
const PLAYER_WAIT := 4.0
const MENU_GO := ["play", "start", "new game", "begin", "continue", "go", "ok", "confirm", "select", "ready", "next", "enter"]
const MENU_AVOID := ["quit", "exit", "option", "setting", "back", "credit", "menu", "fullscreen", "volume", "mute"]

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
var _set_up := false
var _menu_presses := 0
var _menu_next := 0.3
var _offset := 0.0
var _player_path := ""
var _player_kind := ""
var _demo: RefCounted = null
var _demo_frame0 := 0
var _demo_dt_ms := 0.0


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
		elif arg.begins_with("--demo="):
			var replayer: Script = load("res://addons/buildparty_ci/demo.gd")
			var loaded: Dictionary = replayer.load_file(arg.substr(7)) if replayer != null else {"error": "demo replayer missing"}
			if loaded.has("error"):
				_emit({"event": "error", "message": "demo: " + str(loaded.error)})
				quit(4)
				return
			_demo = replayer.new()
			_demo.setup(loaded.demo, self, "", _emit, _grab, _press, _release)
			_demo.set("_refind", _find_player)
			_rng.seed = int(loaded.demo.get("seed", 1))
	if _demo != null:
		_seconds = 3600.0  # until the demo is in play and over (it ends the run)
	if _out.is_empty():
		printerr("playtest.gd: pass -- --out=/abs/dir")
		quit(2)
		return
	seed(_rng.seed)
	_no_render = DisplayServer.get_name() == "headless"
	var path: String = ProjectSettings.get_setting("application/run/main_scene", "")
	if _demo != null:
		_demo.set("_out", _out)
		if not _demo.scene().is_empty():
			path = _demo.scene()
		# T-95: setup.set (which level to start on) before the scene loads.
		if _demo.has_method("presets"):
			for why in _demo.presets(self):
				_emit({"event": "error", "message": "demo: " + str(why)})
	var packed := load(path) as PackedScene
	if packed == null:
		_emit({"event": "error", "message": "cannot load main scene '%s'" % path})
		quit(3)
		return
	var scene := packed.instantiate()
	root.add_child(scene)
	# Like a normal run, so the game's own change_scene_to_*() replaces it.
	current_scene = scene
	_start_usec = Time.get_ticks_usec()
	_emit({"event": "start", "scene": path, "seconds": _seconds, "seed": _rng.seed, "render": not _no_render, "demo": _demo != null})


func _process(delta: float) -> bool:
	if _done:
		return false
	_t += delta
	_frame += 1
	if _frame >= 2 and not _set_up:
		_enter_game()
	if _set_up and _demo != null:
		if _demo_dt_ms == 0.0:
			_demo_dt_ms = delta * 1000.0
		if _demo.step(float(_frame - _demo_frame0) * _demo_dt_ms, _frame):
			_seconds = _t
	elif _set_up:
		_measure()
		_drive()
		_capture()
	if _t >= _next_tick:
		_emit({"event": "tick", "t": snappedf(_t, 0.01), "frame": _frame})
		_next_tick += 0.25
	if _t >= _seconds:
		_finish()
	return false


## Get past title menus, then set up. A game that starts with its player set
## up at frame 2 exactly as before (no offset).
func _enter_game() -> void:
	if _find_player(false) != null or _t >= PLAYER_WAIT or (_menu_presses > 0 and _t >= MENU_DEADLINE):
		_begin()
		return
	if _t < _menu_next:
		return
	# After the last press, wait one more MENU_EVERY for the level (and a
	# deferred player spawn) before setting up.
	if _menu_presses >= MENU_MAX:
		_begin()
		return
	_menu_next = _t + MENU_EVERY
	var b := _start_button()
	if b == null:
		# No start menu (or a scene change still under way): look again next
		# time. A game whose player is there at frame 2 never gets here.
		return
	if _menu_presses == 0:
		_first_screen()
	_menu_presses += 1
	_emit({"event": "menu", "t": snappedf(_t, 0.01), "frame": _frame, "pressed": _button_label(b), "path": str(b.get_path())})
	b.pressed.emit()


## The title screen as a player first sees it, before any press: task
## criteria often ask about it, and the later shots are all in the game.
func _first_screen() -> void:
	if _no_render:
		return
	var file := _out.path_join("shot-0.png")
	var img := _grab()
	if img != null and img.save_png(file) == OK:
		_emit({"event": "shot", "t": snappedf(_t, 0.01), "frame": _frame, "path": file, "first_screen": true})


func _begin() -> void:
	# Set up at frame 2 (player already there): probe times as before. Later
	# (after menus, or a late spawn): the probe plan starts from now.
	_offset = 0.0 if _frame <= 2 else _t
	_setup()


## The first visible, enabled button whose label says "start the game"; null
## if none.
func _start_button() -> BaseButton:
	for b in _buttons(root):
		var words := _words(_button_label(b))
		if _has_any(words, MENU_AVOID):
			continue
		if _has_any(words, MENU_GO):
			return b
	return null


## " play  game " style: lower-case letters only, words padded by spaces, so
## " go " matches "Go!" but not "Logo".
func _words(label: String) -> String:
	var out := " "
	for ch in label.to_lower():
		out += ch if (ch >= "a" and ch <= "z") else " "
	return out + " "


func _has_any(words: String, list: Array) -> bool:
	var squeezed := " " + " ".join(words.split(" ", false)) + " "
	for w in list:
		if squeezed.contains(" " + w + " "):
			return true
	return false


func _buttons(n: Node) -> Array[BaseButton]:
	var out: Array[BaseButton] = []
	if n is BaseButton and (n as BaseButton).is_visible_in_tree() and not (n as BaseButton).disabled:
		out.append(n)
	for c in n.get_children():
		out.append_array(_buttons(c))
	return out


func _button_label(b: BaseButton) -> String:
	if b is Button and not (b as Button).text.is_empty():
		return (b as Button).text
	return String(b.name)


## Find the player and the movement actions, and lay out the probe windows.
func _setup() -> void:
	_set_up = true
	_player = _find_player()
	if _player != null:
		_player_path = str(_player.get_path())
		_player_kind = _player.get_class()
	if _demo != null:
		_demo_setup()
		return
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

	# A late setup (menus, a late spawn) must still fit every probe window
	# before the run ends: pull the offset back into the boot time if not.
	var span := BOOT_SECONDS + (WINDOW + GAP) * float(1 + _actions.size())
	_offset = clampf(_seconds - 0.2 - span, 0.0, _offset)
	var at := _offset + BOOT_SECONDS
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
		var first := _offset + BOOT_SECONDS
		_shot_times.append(first if i == 0 else first + (_seconds - first - 0.2) * float(i) / float(maxi(1, _shots - 1)))
	var seq_span := maxf(_probe_end - _offset - BOOT_SECONDS, 1.0)
	for i in _frames:
		_seq_times.append(_offset + BOOT_SECONDS + seq_span * float(i) / float(maxi(1, _frames)))
	_emit({
		"event": "setup",
		"player": _player_path,
		"player_kind": _player_kind,
		"actions": _actions,
		"random_actions": _random_actions,
		"menu_presses": _menu_presses,
		"t": snappedf(_t, 0.01),
	})


## Demo mode: no probes, no random input. Demo time 0 is this frame (the game
## is in play, after any start menu); the seeded RNG restarts here so menus
## that took a different number of frames can't shift the game's randomness.
func _demo_setup() -> void:
	seed(_rng.seed)
	_demo_frame0 = _frame
	_demo.start(_player, _frame)
	_emit({
		"event": "setup",
		"player": _player_path,
		"player_kind": _player_kind,
		"actions": [],
		"random_actions": [],
		"menu_presses": _menu_presses,
		"demo": true,
		"t": snappedf(_t, 0.01),
	})


## The player: a 2D or 3D node in the "player" group first, else a search by
## name, then by script file name. With weak false, only a sure player: one in
## the group, or a name/script match that is a physics body or already has
## something to show (a 2D or 3D child). A bare node that only looks like a
## player by name may be a container still waiting for its spawn (T-54d).
func _find_player(weak := true) -> Node:
	for n in get_nodes_in_group("player"):
		if n is Node2D or n is Node3D:
			return n
	return _search(root, weak)


## By name first over the whole tree, then by script file name, so a manager
## or spawner with a player_*.gd script never wins over the node named Player.
func _search(n: Node, weak: bool) -> Node:
	var found := _search_by(n, false, weak)
	return found if found != null else _search_by(n, true, weak)


func _search_by(n: Node, by_script: bool, weak: bool) -> Node:
	if (n is Node2D or n is Node3D) and _player_ish(n, by_script) and not _container(n):
		if weak or n is CollisionObject2D or n is CollisionObject3D or _has_body(n):
			return n
	for c in n.get_children():
		var found := _search_by(c, by_script, weak)
		if found != null:
			return found
	return null


func _player_ish(n: Node, by_script: bool) -> bool:
	return _player_script(n) if by_script else String(n.name).to_lower().begins_with("player")


## A node that holds players rather than being one: named "Players", or with a
## child that is a player itself (a 2D/3D node in the "player" group, or a
## physics body named or scripted like a player) or a player spawner. A
## physics body is never a container: its own PlayerSprite, PlayerCamera or
## PlayerInput children don't make it one (T-54d review).
func _container(n: Node) -> bool:
	if n is CollisionObject2D or n is CollisionObject3D:
		return false
	if String(n.name).to_lower() == "players":
		return true
	for c in n.get_children():
		if (c is Node2D or c is Node3D) and c.is_in_group("player"):
			return true
		if (c is CollisionObject2D or c is CollisionObject3D) and (_player_ish(c, false) or _player_ish(c, true)):
			return true
		if c is MultiplayerSpawner or (_player_ish(c, false) and String(c.name).to_lower().ends_with("spawner")):
			return true
	return false


func _has_body(n: Node) -> bool:
	for c in n.get_children():
		if c is CanvasItem or c is Node3D:
			return true
	return false


## Spawned players often get an engine name ("@CharacterBody3D@12"); their
## script file usually still says what they are (res://scripts/player.gd).
func _player_script(n: Node) -> bool:
	var sc: Script = n.get_script()
	return sc != null and sc.resource_path.get_file().to_lower().begins_with("player")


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
				_release(_pressed)
			if want != "":
				_press(want)
				_emit({"event": "input", "t": snappedf(_t, 0.01), "frame": _frame, "press": want})
			_pressed = want
		return
	if _pressed != "":
		_release(_pressed)
		_pressed = ""
	if _random_actions.is_empty() or _t < _next_random:
		return
	_next_random += RANDOM_EVERY
	if _random_held != "":
		_release(_random_held)
		_random_held = ""
	if _rng.randf() < 0.75:
		_random_held = _random_actions[_rng.randi_range(0, _random_actions.size() - 1)]
		_press(_random_held)


## Press an action the way a player would: the action itself, and the keys
## bound to it as key events, so games that poll keys directly
## (Input.is_physical_key_pressed) see the press too.
func _press(action: String) -> void:
	Input.action_press(action)
	_send_keys(action, true)


func _release(action: String) -> void:
	Input.action_release(action)
	_send_keys(action, false)


## Not for ui_accept, ui_select, ui_cancel and the like: their keys (Enter,
## Space, Esc) would press the game's own focused buttons. Arrow actions
## (ui_left...) do send keys: kits move the player with them.
const NO_KEYS := ["ui_accept", "ui_select", "ui_cancel", "ui_focus_next", "ui_focus_prev", "ui_menu"]


func _send_keys(action: String, down: bool) -> void:
	if NO_KEYS.has(action) or not InputMap.has_action(action):
		return
	for e in InputMap.action_get_events(action):
		if e is InputEventKey:
			var k := e as InputEventKey
			var code := k.physical_keycode if k.physical_keycode != KEY_NONE else k.keycode
			if code == KEY_NONE:
				continue
			var ev := InputEventKey.new()
			ev.keycode = k.keycode if k.keycode != KEY_NONE else code
			ev.physical_keycode = code
			ev.pressed = down
			Input.parse_input_event(ev)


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
		_release(_pressed)
	if _random_held != "":
		_release(_random_held)
	var demo_result: Variant = null
	if _demo != null:
		demo_result = _demo.finish(float(_frame - _demo_frame0) * _demo_dt_ms if _set_up else 0.0)
		_emit({"event": "demo_end", "t": snappedf(_t, 0.01), "frame": _frame, "result": demo_result})
	else:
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
		# The player found at setup, even if the game freed it later (a level
		# reload after the probes): the probes measured that node.
		"player": _player_path,
		"player_kind": _player_kind,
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
