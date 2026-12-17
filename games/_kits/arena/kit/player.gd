extends "res://scripts/player.gd"
## One friend's hero in the arena, run by the server (T-19). The template's
## player.gd reads WASD itself; here the owner sends its move direction
## (Net.send_to_server -> set_input) and the server moves the body, takes
## contact hits and regenerates health. Everyone animates from the synced
## `move_dir`. Each hero has one orbiting saw (the template's SawSystem); the
## server decides what it hits and credits the kill to its owner. Dropping
## to 0 health respawns you in the middle (no game over in a shared world).

const KitBoot := preload("res://addons/bp_kit/kit_boot.gd")
const KitUtil := preload("res://addons/bp_kit/kit_util.gd")

## Synced from the server.
@export var display_name := "Player"
## The stable id this hero's save is kept under (T-24b): the party member id
## or a device id (KitBoot.member_id()). Set once by the server.
@export var member_id := ""
@export var color := Color.WHITE
@export var move_dir := Vector2.ZERO
@export var xp := 0
@export var kills := 0
@export var downs := 0
@export var blinking := false

var peer_id := 0
var slot := 0
var spawn_point := Vector2.ZERO
## Set by tests and the CI driver instead of the keyboard (null = read input).
var input_override: Variant = null
## The server stops simulating a frozen player (CI convergence check).
var frozen := false

var _input := Vector2.ZERO
var _sent := Vector2(INF, INF)


func _ready() -> void:
	add_to_group(&"player")
	super()
	peer_id = String(name).to_int()
	set_meta(&"bp_id", "player_%d" % peer_id)
	Net.sync(self, ["position", "health", "max_health", "display_name", "member_id", "color", "move_dir", "xp",
		"kills", "downs", "blinking"])
	$Camera2D.enabled = is_mine()
	$SawSystem.add_saw()
	died.connect(_on_died)
	if is_mine():
		var wanted := KitBoot.wanted_name()
		if not wanted.is_empty():
			Net.send_to_server(self, &"set_display_name", [wanted])
		Net.send_to_server(self, &"set_member_id", [KitBoot.member_id()])


func is_mine() -> bool:
	return peer_id == Net.my_id()


func _physics_process(delta: float) -> void:
	if is_mine():
		var dir: Vector2 = input_override if input_override != null else _read_input()
		if dir != _sent:
			_sent = dir
			Net.send_to_server(self, &"set_input", [dir])
	if Net.is_server():
		server_step(delta)
	_animate(move_dir)
	anim.self_modulate = Color.WHITE.lerp(color, 0.3)


## The server's tick: the template's movement, with the sent direction.
func server_step(_delta: float) -> void:
	move_dir = Vector2.ZERO if frozen else _input
	velocity = move_dir * speed
	move_and_slide()
	var limit := world_half_size - body_radius
	global_position = global_position.clamp(Vector2(-limit, -limit), Vector2(limit, limit))


func _process(delta: float) -> void:
	if Net.is_server() and not frozen:
		super(delta)  # contact hits, i-frames, regen, depth sort
		blinking = _invuln_timer > 0.0
		return
	z_index = 2 + int((clampf(global_position.y + 34.0, -1500.0, 1500.0) + 1500.0) / 75.0)
	anim.modulate.a = (0.3 if fmod(Time.get_ticks_msec() / 1000.0, 0.2) < 0.1 else 1.0) if blinking else 1.0


func _animate(dir: Vector2) -> void:
	var want := "idle"
	anim.flip_h = false
	if dir != Vector2.ZERO:
		if absf(dir.x) > absf(dir.y):
			want = "walk_right"
			anim.flip_h = dir.x < 0.0
		else:
			want = "walk_down" if dir.y > 0.0 else "walk_up"
	if anim.animation != want:
		anim.play(want)
	dust.emitting = dir != Vector2.ZERO


## Called by the owner through Net.send_to_server. Ignores everyone else.
@rpc("any_peer", "call_remote", "reliable")
func set_input(dir: Vector2) -> void:
	if not Net.is_server() or not Net.sender_owns(self) or not dir.is_finite():
		return
	_input = dir.limit_length(1.0)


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


func apply_hit(amount: float) -> bool:
	if not Net.is_server() or frozen:
		return false
	return super(amount)


func _on_died() -> void:
	if not Net.is_server():
		return
	downs += 1
	health = max_health
	position = spawn_point
	_invuln_timer = invuln_time


## A kill by this hero's saw (the server calls it).
func credit_kill() -> void:
	kills += 1


func _read_input() -> Vector2:
	return Input.get_vector(&"move_left", &"move_right", &"move_up", &"move_down")


## This hero's part of WorldState (keyed by display name).
func get_state() -> Dictionary:
	return {"pos": KitUtil.vec_to_array(position), "health": health, "xp": xp, "kills": kills, "downs": downs}


func set_state(s: Dictionary) -> void:
	position = KitUtil.array_to_vec2(s.get("pos"), position)
	health = clampf(float(s.get("health", health)), 1.0, max_health)
	xp = maxi(0, int(s.get("xp", xp)))
	kills = maxi(0, int(s.get("kills", kills)))
	downs = maxi(0, int(s.get("downs", downs)))
