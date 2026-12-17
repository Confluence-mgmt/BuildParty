extends SceneTree
## BuildParty worker eval (T-54): runs one task's hidden verifier, a
## state-assertion script the worker never sees, against a game folder.
##
## godot --headless --path <game> --fixed-fps 30 \
##   -s res://addons/buildparty_eval/eval_runner.gd -- --out=/abs/dir [--max-seconds=60]
##
## tools/worker-eval copies this file, eval_api.gd and the task's check.gd into
## the game's addons/buildparty_eval/ for the run only (a fresh copy of the
## worker's result, never the worker's own folder). check.gd has
## `func run(v) -> void`, a coroutine that drives the game through `v`
## (eval_api.gd) and records each expectation with `v.expect()`. The runner
## prints one `BP_EVAL {json}` line per event and writes result.json to --out.
## The run passes when check.gd reaches its end, at least one expectation was
## recorded, and none failed. A script error in check.gd (say, a property the
## base game does not have) stops the coroutine: no `done` event, so it fails.

const TAG := "BP_EVAL "
const FPS := 30

var _out := ""
var _max_frames := 60 * FPS
var _frame := 0
var _api: RefCounted
var _finished := false
## Per-run secret from tools/worker-eval (nonce.txt, read then deleted here):
## every event carries it, so game code that prints look-alike lines fails.
var _nonce := ""


func _initialize() -> void:
	for arg in OS.get_cmdline_user_args():
		if arg.begins_with("--out="):
			_out = arg.substr(6)
		elif arg.begins_with("--max-seconds="):
			_max_frames = int(clampf(arg.substr(14).to_float(), 5.0, 300.0) * FPS)
	if _out.is_empty():
		printerr("eval_runner.gd: pass -- --out=/abs/dir")
		quit(2)
		return
	var nonce_path := "res://addons/buildparty_eval/nonce.txt"
	if FileAccess.file_exists(nonce_path):
		_nonce = FileAccess.get_file_as_string(nonce_path).strip_edges()
		DirAccess.remove_absolute(ProjectSettings.globalize_path(nonce_path))
	seed(1)
	var api_script := load("res://addons/buildparty_eval/eval_api.gd") as GDScript
	var check_script := load("res://addons/buildparty_eval/check.gd") as GDScript
	if api_script == null or check_script == null:
		emit({"event": "error", "message": "eval_api.gd or check.gd did not load"})
		_end(3)
		return
	_api = api_script.new(self, FPS)
	_api.emit = emit
	emit({"event": "start", "max_seconds": _max_frames / FPS})
	_go.call_deferred(check_script)


func _go(check_script: GDScript) -> void:
	var check: Object = check_script.new()
	await check.run(_api)
	if _finished:
		return
	var r: Dictionary = _api.summary()
	r["event"] = "done"
	emit(r)
	_end(0)


func _process(_delta: float) -> bool:
	if _finished:
		return true
	_frame += 1
	if _api != null:
		_api.frame = _frame
	if _frame > _max_frames:
		emit({"event": "timeout", "frames": _frame, "message": "the verifier did not finish in %d s of game time" % (_max_frames / FPS)})
		_end(5)
	return false


func emit(e: Dictionary) -> void:
	e["frame"] = _frame
	e["n"] = _nonce
	print(TAG + JSON.stringify(e))


func _end(code: int) -> void:
	_finished = true
	if _api != null:
		var r: Dictionary = _api.summary()
		r["exit"] = code
		var f := FileAccess.open(_out.path_join("result.json"), FileAccess.WRITE)
		if f != null:
			f.store_string(JSON.stringify(r, "  "))
			f.close()
	quit(code)
