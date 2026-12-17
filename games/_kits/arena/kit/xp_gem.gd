extends "res://scripts/xp_gem.gd"
## The template's XP gem, decided by the server (T-19): a hero's magnet pulls
## it on the server only; when it reaches the hero the server adds the XP to
## that hero and frees it (clients lose it through the MultiplayerSpawner).

const KitUtil := preload("res://addons/bp_kit/kit_util.gd")
var frozen := false


func _ready() -> void:
	super()
	set_meta(&"bp_id", String(name))
	add_to_group(&"kit_freezable")
	Net.sync(self, ["position", "xp_value"])


func attract_to(p: Node2D) -> void:
	if Net.is_server():
		super(p)


func _physics_process(delta: float) -> void:
	if not Net.is_server() or frozen or not is_instance_valid(_target):
		return
	global_position = global_position.move_toward(_target.global_position, fly_speed * delta)
	if global_position.distance_to(_target.global_position) <= COLLECT_DIST:
		_target.xp += xp_value
		queue_free()


func get_state() -> Dictionary:
	return {"pos": KitUtil.vec_to_array(position), "xp": xp_value}

