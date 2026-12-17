extends "res://scripts/crumble_block.gd"
## The template's crumbling block, decided by the server (T-19): the server
## starts the fuse when a player lands on it and `broken` syncs to everyone.

@export var broken := false

var _shown := false


func _ready() -> void:
	super()
	Net.sync(self, ["broken"], true)


func _process(_delta: float) -> void:
	if broken == _shown:
		return
	_shown = broken
	col.set_deferred("disabled", broken)
	sprite.position.x = 0.0
	if broken:
		Sfx.play("crumble")
		sprite.modulate.a = 0.0
	else:
		create_tween().tween_property(sprite, "modulate:a", 1.0, 0.3)


func _on_top(body: Node) -> void:
	if Net.is_server():
		super(body)


func _crumble() -> void:
	await get_tree().create_timer(fuse).timeout
	broken = true
	await get_tree().create_timer(respawn_time).timeout
	broken = false
	_triggered = false
