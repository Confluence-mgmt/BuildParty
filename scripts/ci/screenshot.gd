extends SceneTree
## CI helper: loads the project's main scene, waits, saves the viewport as a PNG, quits.
## Usage: godot --path <game> -s res://addons/buildparty_ci/screenshot.gd -- --out=/abs/shot.png --seconds=2
## screenshot.sh copies this file into the game; it is gitignored there.

const MIN_FRAMES := 10

var _out := ""
var _seconds := 2.0
var _elapsed := 0.0
var _frames := 0
var _done := false


func _initialize() -> void:
	for arg in OS.get_cmdline_user_args():
		if arg.begins_with("--out="):
			_out = arg.substr(6)
		elif arg.begins_with("--seconds="):
			_seconds = arg.substr(10).to_float()
	if _out.is_empty():
		printerr("screenshot.gd: pass -- --out=/abs/path.png")
		_finish(2)
		return
	var path: String = ProjectSettings.get_setting("application/run/main_scene", "")
	var packed := load(path) as PackedScene
	if packed == null:
		printerr("screenshot.gd: cannot load main scene '%s'" % path)
		_finish(3)
		return
	root.add_child(packed.instantiate())


func _process(delta: float) -> bool:
	if _done:
		return false
	_elapsed += delta
	_frames += 1
	if _elapsed < _seconds or _frames < MIN_FRAMES:
		return false
	var image := root.get_texture().get_image()
	var err := image.save_png(_out)
	if err != OK:
		printerr("screenshot.gd: save_png failed with %d" % err)
		_finish(4)
	else:
		print("screenshot.gd: saved %dx%d to %s" % [image.get_width(), image.get_height(), _out])
		_finish(0)
	return false


func _finish(code: int) -> void:
	_done = true
	quit(code)
