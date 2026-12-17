extends "res://scripts/saw.gd"
## A saw that every peer draws orbiting its hero, but only the server lets
## hurt enemies (T-19); a kill is credited to the saw's hero.


func _physics_process(delta: float) -> void:
	var hero := get_parent().get_parent()
	if hero.get("frozen"):
		return
	if Net.is_server():
		for a in get_overlapping_areas():
			var b := a.get_parent()
			if b.is_in_group("enemies"):
				b.last_hit_by = hero
		super(delta)
		return
	angle += orbit_speed * delta
	position = Vector2.from_angle(angle) * orbit_radius
	rotation += SPIN_SPEED * delta
