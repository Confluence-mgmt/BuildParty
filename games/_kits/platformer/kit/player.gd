extends "res://scripts/player.gd"
## One friend's platformer hero, run by the server (T-19). The template's
## player.gd moves by reading the keyboard; here the owner only sends its
## input (Net.send_to_server -> set_input) and the server runs the same
## physics, stomps, hits and bounces. Hearts and coins live on the player,
## not in the GameManager autoload, so each friend has their own. Falling off
## or losing the last heart respawns you at your start point (no game over
## in a shared world).

const KitBoot := preload("res://addons/bp_kit/kit_boot.gd")
const KitUtil := preload("res://addons/bp_kit/kit_util.gd")
const MAX_HEARTS := 3
const JUMP_BUFFER := 0.15

## Synced from the server.
@export var display_name := "Player"
## The stable id this hero's save is kept under (T-24b): the party member id
## or a device id (KitBoot.member_id()). Set once by the server.
@export var member_id := ""
@export var color := Color.WHITE
@export var hearts := MAX_HEARTS
@export var coins := 0
@export var goals := 0
@export var facing := 1.0
@export var airborne := false

var peer_id := 0
## Join order (0-based), set by the world before the player enters the tree.
var slot := 0
var spawn_point := Vector2.ZERO
## Set by tests and the CI driver instead of the keyboard (null = read
## input). x = run direction, y < 0 = hold jump.
var input_override: Variant = null
## The server stops simulating a frozen player (CI convergence check).
var frozen := false

var _input_x := 0.0
var _jump_held := false
var _jump_buffer := 0.0
var _sent := Vector2(INF, INF)
var _blink_time := 0.0


func _ready() -> void:
	super()
	peer_id = String(name).to_int()
	set_meta(&"bp_id", "player_%d" % peer_id)
	Net.sync(self, ["position", "velocity", "display_name", "member_id", "color", "hearts", "coins", "goals",
		"facing", "airborne", "invincible"])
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
			Net.send_to_server(self, &"set_input", [dir.x, dir.y < 0.0])
	if Net.is_server():
		if not frozen:
			server_step(delta)
	else:
		_client_animate(delta)
	sprite.flip_h = facing < 0.0
	sprite.self_modulate = Color.WHITE.lerp(color, 0.45)
	_blink_time += delta
	sprite.modulate.a = 0.35 + 0.65 * absf(cos(_blink_time * 18.0)) if invincible else 1.0


## The server's tick: the template's movement with the sent input.
func server_step(delta: float) -> void:
	if not is_on_floor():
		velocity.y += GRAVITY * delta
		coyote = maxf(0.0, coyote - delta)
	else:
		coyote = COYOTE_TIME
	_jump_buffer = maxf(0.0, _jump_buffer - delta)
	if knockback_time > 0.0:
		knockback_time -= delta
	else:
		if _jump_buffer > 0.0 and (is_on_floor() or coyote > 0.0):
			velocity.y = JUMP_VELOCITY
			coyote = 0.0
			_jump_buffer = 0.0
			Sfx.play("jump")
		velocity.x = _input_x * SPEED
		if _input_x != 0.0:
			facing = signf(_input_x)
	move_and_slide()
	_resolve_enemy_collisions()
	_animate(delta)
	airborne = not is_on_floor()
	if global_position.y > kill_y:
		_fall_off()


## Called by the owner through Net.send_to_server. Ignores everyone else.
@rpc("any_peer", "call_remote", "reliable")
func set_input(x: float, jump: bool) -> void:
	if not Net.is_server() or not Net.sender_owns(self) or not is_finite(x):
		return
	if jump and not _jump_held:
		_jump_buffer = JUMP_BUFFER
	_jump_held = jump
	_input_x = clampf(x, -1.0, 1.0)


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


func take_damage(source_pos: Vector2) -> void:
	if not Net.is_server() or dead or invincible or frozen:
		return
	hearts -= 1
	if hearts <= 0:
		Sfx.play("death")
		respawn()
		return
	Sfx.play("hurt")
	var dir_x := signf(global_position.x - source_pos.x)
	velocity = Vector2((dir_x if dir_x != 0.0 else 1.0) * KNOCKBACK_SIDE, KNOCKBACK_UP)
	knockback_time = KNOCKBACK_TIME
	_blink()


func bounce(strength: float) -> void:
	if Net.is_server() and not frozen:
		super(strength)


func _fall_off() -> void:
	Sfx.play("death")
	hearts = maxi(0, hearts - 1)
	respawn()


## Back to the start point with full hearts (also after the last heart).
func respawn() -> void:
	if hearts <= 0:
		hearts = MAX_HEARTS
	position = spawn_point
	velocity = Vector2.ZERO
	knockback_time = 0.0


## The door: count a goal and start again (the world stays one level).
func reached_goal() -> void:
	goals += 1
	position = spawn_point
	velocity = Vector2.ZERO


func _client_animate(delta: float) -> void:
	if airborne:
		sprite.texture = jump_tex
	elif absf(velocity.x) > 20.0:
		run_time += delta * RUN_FPS * (absf(velocity.x) / SPEED)
		sprite.texture = run_frames[int(run_time) % run_frames.size()]
	else:
		sprite.texture = idle_tex


func _read_input() -> Vector2:
	var x := Input.get_axis(&"move_left", &"move_right")
	return Vector2(x, -1.0 if Input.is_action_pressed(&"jump") else 0.0)


## This player's part of WorldState (keyed by display name).
func get_state() -> Dictionary:
	return {"pos": KitUtil.vec_to_array(position), "hearts": hearts, "coins": coins, "goals": goals}


func set_state(s: Dictionary) -> void:
	position = KitUtil.array_to_vec2(s.get("pos"), position)
	hearts = clampi(int(s.get("hearts", hearts)), 1, MAX_HEARTS)
	coins = maxi(0, int(s.get("coins", coins)))
	goals = maxi(0, int(s.get("goals", goals)))
	velocity = Vector2.ZERO

