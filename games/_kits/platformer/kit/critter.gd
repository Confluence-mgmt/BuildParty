extends "res://scripts/critter.gd"
## The template's walking critter, run by the server (T-19): only the server
## walks it and decides stomps; clients get its position, direction and
## `dead` flag and only animate. A stomped critter hides instead of being
## freed, so its node path stays valid for WorldState.set_state (revive).

const KitUtil := preload("res://addons/bp_kit/kit_util.gd")

var frozen := false
var _shown_dead := false


func _ready() -> void:
	super()
	add_to_group(&"kit_freezable")
	Net.sync(self, ["position", "dir", "dead"])


func _physics_process(delta: float) -> void:
	if dead:
		if not _shown_dead:
			_show_dead()
		return
	if Net.is_server():
		if not frozen:
			super(delta)
		return
	# Clients: the waddle only (the server moves it).
	walk_time += delta * WALK_FPS
	sprite.texture = walk_frames[int(walk_time) % walk_frames.size()]
	sprite.flip_h = dir < 0


func on_stomped() -> float:
	if not Net.is_server() or dead or not STOMPABLE:
		return 0.0
	dead = true
	_show_dead()
	return STOMP_BOUNCE


func _show_dead() -> void:
	_shown_dead = true
	velocity = Vector2.ZERO
	collision_layer = 0
	$CollisionShape2D.set_deferred("disabled", true)
	var tw := create_tween()
	tw.tween_property(sprite, "scale", base_scale * Vector2(1.35, 0.2), 0.08)
	tw.tween_interval(0.18)
	tw.tween_property(sprite, "modulate:a", 0.0, 0.15)


func get_state() -> Dictionary:
	return {"pos": KitUtil.vec_to_array(position), "dir": dir, "dead": dead}


func set_state(s: Dictionary) -> void:
	position = KitUtil.array_to_vec2(s.get("pos"), position)
	dir = -1 if int(s.get("dir", dir)) < 0 else 1
	var want_dead := bool(s.get("dead", false))
	if want_dead and not dead:
		dead = true
		_show_dead()
	elif not want_dead and dead:
		dead = false
		_shown_dead = false
		collision_layer = 4
		$CollisionShape2D.set_deferred("disabled", false)
		sprite.scale = base_scale
		sprite.modulate.a = 1.0

