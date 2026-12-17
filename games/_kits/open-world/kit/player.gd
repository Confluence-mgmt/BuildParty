extends "res://scripts/movement_player.gd"
## One friend's explorer, run by the server (T-19). The template's
## movement_player.gd reads the keyboard and mouse itself; here the owner
## sends its move vector, jump and facing (Net.send_to_server -> set_input)
## and the server runs the template's walk, jump and mantle with them.
## Everyone sees the server's position and facing; the owner turns its own
## camera locally (so looking around never waits for the server). Third
## person by default so friends see each other; V switches the view.

const KitBoot := preload("res://addons/bp_kit/kit_boot.gd")
const KitUtil := preload("res://addons/bp_kit/kit_util.gd")
## Fall below this height and you are put back at your start.
const KILL_Y := -60.0

## Synced from the server.
@export var display_name := "Player"
## The stable id this hero's save is kept under (T-24b): the party member id
## or a device id (KitBoot.member_id()). Set once by the server.
@export var member_id := ""
@export var color := Color.WHITE
@export var yaw := 0.0
@export var beacons := 0
@export var bumps := 0

var peer_id := 0
var slot := 0
var spawn_point := Vector3.ZERO
## Set by tests and the CI driver instead of the keyboard (null = read
## input). x = strafe, y = forward (-1) or back (+1). A jump is
## `input_jump`.
var input_override: Variant = null
var input_jump := false
## The server stops simulating a frozen player (CI convergence check).
var frozen := false

var _move := Vector2.ZERO
var _jump_held := false
var _sent := []
var _name_tag: Label3D
var _yaw_ready := false


func _ready() -> void:
	add_to_group(&"player")
	first_person = false
	super()
	peer_id = String(name).to_int()
	set_meta(&"bp_id", "player_%d" % peer_id)
	Net.sync(self, ["position", "velocity", "yaw", "display_name", "member_id", "color", "beacons", "bumps"])
	active = true
	_first_person_camera.current = false
	_third_person_camera.current = is_mine()
	_model.visible = true
	_name_tag = Label3D.new()
	_name_tag.name = "NameTag"
	_name_tag.billboard = BaseMaterial3D.BILLBOARD_ENABLED
	_name_tag.position.y = 2.35
	_name_tag.font_size = 48
	_name_tag.outline_size = 12
	_name_tag.no_depth_test = true
	add_child(_name_tag)
	if is_mine():
		var wanted := KitBoot.wanted_name()
		if not wanted.is_empty():
			Net.send_to_server(self, &"set_display_name", [wanted])
		Net.send_to_server(self, &"set_member_id", [KitBoot.member_id()])


func is_mine() -> bool:
	return peer_id == Net.my_id()


func _unhandled_input(event: InputEvent) -> void:
	if is_mine():
		super(event)


func _input_is_blocked() -> bool:
	return false


func _apply_camera_mode() -> void:
	if _first_person_camera == null:
		return
	_first_person_camera.current = is_mine() and first_person
	_third_person_camera.current = is_mine() and not first_person
	_model.visible = not (first_person and is_mine())


func _physics_process(delta: float) -> void:
	if is_mine() and not _yaw_ready:
		_yaw_ready = true
		rotation.y = yaw  # start facing where the server put us, then turn locally
	if is_mine():
		var move: Vector2 = input_override if input_override != null else _read_move()
		var jump := input_jump or (input_override == null and Input.is_action_pressed(&"jump"))
		var msg := [move, jump, snappedf(rotation.y, 0.01)]
		if msg != _sent:
			_sent = msg
			Net.send_to_server(self, &"set_input", msg)
	else:
		rotation.y = yaw
	if Net.is_server() and not frozen:
		server_step(delta)
	var body: MeshInstance3D = _model.get_node("Body")
	(body.material_override as StandardMaterial3D).albedo_color = color
	_name_tag.text = display_name + (" (you)" if is_mine() else "")
	_name_tag.modulate = color.lightened(0.4)


## The server's tick: the template's walk, jump and mantle with sent input.
func server_step(delta: float) -> void:
	rotation.y = yaw
	if is_mantling:
		_update_mantle(delta)
		return
	var grounded := is_on_floor()
	_coyote_timer = coyote_time if grounded else maxf(_coyote_timer - delta, 0.0)
	_jump_buffer_timer = maxf(_jump_buffer_timer - delta, 0.0)
	if _jump_buffer_timer > 0.0 and _coyote_timer > 0.0:
		velocity.y = jump_velocity
		_jump_buffer_timer = 0.0
		_coyote_timer = 0.0
		grounded = false
	elif not grounded:
		velocity.y -= gravity * (fall_gravity_multiplier if velocity.y < 0.0 else 1.0) * delta
	var wish := transform.basis * Vector3(_move.x, 0.0, _move.y)
	wish.y = 0.0
	if wish.length_squared() > 0.001:
		wish = wish.normalized()
	var horizontal := Vector3(velocity.x, 0.0, velocity.z)
	if wish != Vector3.ZERO:
		horizontal = horizontal.move_toward(wish * walk_speed, (ground_acceleration if grounded else air_acceleration) * delta)
	else:
		horizontal = horizontal.move_toward(Vector3.ZERO, (ground_friction if grounded else air_friction) * delta)
	velocity.x = horizontal.x
	velocity.z = horizontal.z
	if not grounded and _move.y < -0.25 and _try_begin_mantle():
		return
	move_and_slide()
	if global_position.y < KILL_Y:
		respawn()


## Called by the owner through Net.send_to_server. Ignores everyone else.
@rpc("any_peer", "call_remote", "reliable")
func set_input(move: Vector2, jump: bool, facing: float) -> void:
	if not Net.is_server() or not Net.sender_owns(self) or not move.is_finite() or not is_finite(facing):
		return
	if jump and not _jump_held:
		_jump_buffer_timer = jump_buffer_time
	_jump_held = jump
	_move = move.limit_length(1.0)
	yaw = wrapf(facing, -PI, PI)


@rpc("any_peer", "call_remote", "reliable")
func set_display_name(wanted: String) -> void:
	if Net.is_server() and Net.sender_owns(self):
		display_name = KitUtil.clean_name(wanted, slot)


## Who this hero is, for saves (T-24b). Once only, so nobody switches into
## another friend's save mid-game; the WorldState then restores their state.
## "~" is kept for the server (PlayerRoster's extra connections).
@rpc("any_peer", "call_remote", "reliable")
func set_member_id(wanted: String) -> void:
	if Net.is_server() and Net.sender_owns(self) and member_id.is_empty() and KitUtil.is_member_id(wanted) \
			and not wanted.contains("~"):
		member_id = wanted


func respawn() -> void:
	position = spawn_point
	velocity = Vector3.ZERO
	is_mantling = false


## A drone hit this explorer (server): count it and push them back.
func bumped(from: Vector3) -> void:
	bumps += 1
	var away := global_position - from
	away.y = 0.0
	velocity = away.normalized() * 12.0 + Vector3.UP * 6.0


func _read_move() -> Vector2:
	return Input.get_vector(&"move_left", &"move_right", &"move_up", &"move_down")


func get_state() -> Dictionary:
	return {"pos": KitUtil.vec_to_array(position), "yaw": yaw, "beacons": beacons, "bumps": bumps}


func set_state(s: Dictionary) -> void:
	position = KitUtil.array_to_vec3(s.get("pos"), position)
	yaw = wrapf(float(s.get("yaw", yaw)), -PI, PI)
	rotation.y = yaw
	beacons = maxi(0, int(s.get("beacons", beacons)))
	bumps = maxi(0, int(s.get("bumps", bumps)))
	velocity = Vector3.ZERO
