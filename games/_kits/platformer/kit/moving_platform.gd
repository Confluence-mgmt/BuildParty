extends "res://scripts/moving_platform.gd"
## The template's moving platform, moved by the server only (T-19); clients
## get its position, so everyone stands on the same platform.

var frozen := false


func _ready() -> void:
	super()
	add_to_group(&"kit_freezable")
	Net.sync(self, ["position"])


func _physics_process(delta: float) -> void:
	if Net.is_server() and not frozen:
		super(delta)
