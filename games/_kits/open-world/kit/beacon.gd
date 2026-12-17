extends Area3D
## A glowing beacon by the road: the first explorer to touch it takes it (the
## server decides); `collected` syncs to everyone and the beacon goes dark.
## Built in code by kit/world.gd at seeded spots, the same on every peer.

@export var collected := false

var _mesh: MeshInstance3D
var _shown := false


func _ready() -> void:
	monitoring = true
	collision_layer = 0
	collision_mask = 0xFFFFFFFF
	var shape := CollisionShape3D.new()
	var sphere := SphereShape3D.new()
	sphere.radius = 1.6
	shape.shape = sphere
	shape.position.y = 1.2
	add_child(shape)
	_mesh = MeshInstance3D.new()
	var mesh := SphereMesh.new()
	mesh.radius = 0.7
	mesh.height = 1.4
	_mesh.mesh = mesh
	_mesh.position.y = 1.2
	var mat := StandardMaterial3D.new()
	mat.albedo_color = Color(1.0, 0.85, 0.25)
	mat.emission_enabled = true
	mat.emission = Color(1.0, 0.75, 0.2)
	mat.emission_energy_multiplier = 2.5
	_mesh.material_override = mat
	add_child(_mesh)
	body_entered.connect(_on_body_entered)
	Net.sync(self, ["collected"], true)


func _process(delta: float) -> void:
	_mesh.rotate_y(delta * 1.5)
	if collected != _shown:
		_shown = collected
		_mesh.visible = not collected


func _on_body_entered(body: Node) -> void:
	if not Net.is_server() or collected or not body.is_in_group(&"player") or body.get("frozen"):
		return
	collected = true
	body.beacons += 1


func get_state() -> Dictionary:
	return {"collected": collected}


func set_state(s: Dictionary) -> void:
	collected = bool(s.get("collected", collected))
