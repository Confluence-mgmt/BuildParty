extends Node3D
## A hovering drone, run by the server: it patrols between two road points
## and chases the nearest explorer within CHASE_RANGE; touching one bumps
## them back (counted on the explorer). Clients get its position.

const KitUtil := preload("res://addons/bp_kit/kit_util.gd")
const CHASE_RANGE := 22.0
const SPEED := 6.0
const HOVER := 2.2
const HIT_RANGE := 1.6
const HIT_COOLDOWN := 1.0

@export var patrol_a := Vector3.ZERO
@export var patrol_b := Vector3.ZERO

var frozen := false
var generator: Node
var _to_b := true
var _cooldown := 0.0


func _ready() -> void:
	add_to_group(&"kit_freezable")
	var mesh := MeshInstance3D.new()
	var box := PrismMesh.new()
	box.size = Vector3(1.4, 0.9, 1.4)
	mesh.mesh = box
	mesh.rotation.x = PI
	var mat := StandardMaterial3D.new()
	mat.albedo_color = Color(0.9, 0.25, 0.3)
	mat.emission_enabled = true
	mat.emission = Color(0.8, 0.1, 0.15)
	mesh.material_override = mat
	add_child(mesh)
	Net.sync(self, ["position"])


func _physics_process(delta: float) -> void:
	if not Net.is_server() or frozen:
		return
	_cooldown = maxf(0.0, _cooldown - delta)
	var target := _nearest_explorer()
	var goal: Vector3
	if target != null:
		goal = target.global_position
	else:
		goal = patrol_b if _to_b else patrol_a
		if Vector2(position.x - goal.x, position.z - goal.z).length() < 1.0:
			_to_b = not _to_b
	var flat := Vector3(goal.x - position.x, 0.0, goal.z - position.z)
	if flat.length() > 0.05:
		position += flat.limit_length(SPEED * delta)
	position.y = (generator.get_height_at(position.x, position.z) if generator != null else 0.0) + HOVER
	if target != null and _cooldown <= 0.0 and target.global_position.distance_to(global_position) < HIT_RANGE + HOVER:
		_cooldown = HIT_COOLDOWN
		target.bumped(global_position)


func _nearest_explorer() -> Node3D:
	var best: Node3D = null
	var best_d := CHASE_RANGE
	for p in get_tree().get_nodes_in_group(&"player"):
		var d: float = (p.global_position - global_position).length()
		if d < best_d:
			best_d = d
			best = p
	return best


func get_state() -> Dictionary:
	return {"pos": KitUtil.vec_to_array(position)}


func set_state(s: Dictionary) -> void:
	position = KitUtil.array_to_vec3(s.get("pos"), position)


