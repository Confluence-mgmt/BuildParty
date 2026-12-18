extends SceneTree
## T-26c: a fork bomb (run with --script), flattened: 40 processes that stay alive, so the run
## holds well over the 16-process cap until the watchdog kills it. A classic `b | b &` bomb
## is not used: its shells exit at once, so under RLIMIT_NPROC it can die out between two
## watchdog ticks (contained, but the test would race it), and its churn makes /proc slow
## to list. RLIMIT_NPROC (512) is what bounds a real storm. (No "$" here: Godot's
## OS.execute drops shell variables from the command line.)
func _init() -> void:
	OS.execute("sh", ["-c", "sleep 30 & ".repeat(40) + "wait"])
	quit()
