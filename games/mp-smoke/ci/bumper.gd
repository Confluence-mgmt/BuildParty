extends Node
## CI helper for the world persistence check (T-24, server/worlds Godot
## tests): on the authority, bumps the shared counter every --ci-bump-every
## seconds and prints the value, so a test can kill the server and know what
## the world held. Added by main.gd only with that flag; excluded from the web
## export (ci/*).

var _every := 0.2
var _t := 0.0


func _ready() -> void:
	_every = maxf(float(Net.cli.extra.get("ci-bump-every", "0.2")), 0.05)


func _process(delta: float) -> void:
	if not Net.is_server():
		return
	_t += delta
	if _t >= _every:
		_t = 0.0
		var counter = get_parent().get_node("Counter")
		counter.value += 1
		print("bumper: counter=%d" % counter.value)
