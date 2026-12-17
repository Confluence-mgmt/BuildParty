extends "res://scripts/coin.gd"
## The template's coin with a server-side pickup (T-19): the server credits
## the player who touched it first; everyone sees it pop.

const Pickup := preload("res://kit/pickup.gd")

var _shown := false


func _ready() -> void:
	super()
	Net.sync(self, ["collected"], true)


func _process(_delta: float) -> void:
	if collected != _shown:
		_shown = collected
		if collected:
			Pickup.pop(self, sprite, base_scale, [_spin, _bob])
		else:
			Pickup.restore(self, sprite, base_scale)


func _on_body_entered(body: Node) -> void:
	if not Net.is_server() or collected or not body.is_in_group("player") or body.get("frozen"):
		return
	collected = true
	body.coins += 1
	Sfx.play("coin")


func get_state() -> Dictionary:
	return {"collected": collected}


func set_state(s: Dictionary) -> void:
	collected = bool(s.get("collected", collected))
