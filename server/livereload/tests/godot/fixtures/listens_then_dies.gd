extends Node
## T-20c test fixture: a build that starts, listens and dies about 1 s later
## (a bad _ready in a scene, or a crash on an early tick, after the world
## server is up). reload.test.ts registers it as an autoload in one build.
## Only the world server dies; clients that run this build stay up.


func _ready() -> void:
	if not OS.get_cmdline_user_args().has("--server"):
		return
	# The main scene's _ready (where the world calls Net.start_server) runs in
	# the first frame; from the next one on, the server listens.
	await get_tree().process_frame
	await get_tree().create_timer(1.0).timeout
	print("T-20c fixture: the listening build exits now")
	get_tree().quit(3)
