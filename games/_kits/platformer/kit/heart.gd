extends "res://scripts/heart.gd"
## The template's heart pickup with a server-side pickup (T-19): heals the
## player who touched it (up to their max) and pops for everyone. A player
## at full health leaves it for a friend.

const Pickup := preload("res://kit/pickup.gd")

var _shown := false


func _ready() -> void:
	super()
	Net.sync(self, ["collected"], true)


func _process(_delta: float) -> void:
	if collected != _shown:
		_shown = collected
		if collected:
			Pickup.pop(self, sprite, base_scale, [_pulse, _bob])
		else:
			Pickup.restore(self, sprite, base_scale)


func _on_body_entered(body: Node) -> void:
	if not Net.is_server() or collected or not body.is_in_group("player") or body.get("frozen"):
		return
	if body.hearts >= body.MAX_HEARTS:
		return
	collected = true
	body.hearts += 1
	Sfx.play("heart")


func get_state() -> Dictionary:
	return {"collected": collected}


func set_state(s: Dictionary) -> void:
	collected = bool(s.get("collected", collected))
