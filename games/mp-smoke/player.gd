extends Node2D
## One friend's square. The server owns position and color; the owning client
## only sends its input direction (Net.send_to_server -> set_input), so a
## client can never teleport itself or move someone else.

const SPEED := 200.0
## Where a square's center may go: the floor (16..624, 56..344) minus half a square.
const WORLD := Rect2(32, 72, 576, 256)

## Synced from the server (spawn and every tick).
@export var color := Color.WHITE
## Who this square is (T-24d): set by the server at spawn from the verified
## world ticket (Net.member_of); its place is saved under it.
@export var member_id := ""

var peer_id := 0
## Set by tests and the CI bot instead of the keyboard (null = read input).
var input_override: Variant = null
## The authority stops applying input when frozen (CI convergence check).
var frozen := false

var _input := Vector2.ZERO
var _sent := Vector2.ZERO


func _ready() -> void:
	peer_id = String(name).to_int()
	Net.sync(self, ["position", "color", "member_id"])
	$Tag.text = "you" if is_mine() else "friend"


func is_mine() -> bool:
	return peer_id == Net.my_id()


func _physics_process(delta: float) -> void:
	$Body.color = color
	if is_mine():
		var dir: Vector2 = input_override if input_override != null else _read_input()
		if dir != _sent:
			_sent = dir
			Net.send_to_server(self, &"set_input", [dir])
	if Net.is_server():
		step(delta)


## Authority: move by the last input received.
func step(delta: float) -> void:
	if frozen:
		return
	position = (position + _input * SPEED * delta).clamp(WORLD.position, WORLD.end)


## Called by the owner through Net.send_to_server. Ignores anyone else.
@rpc("any_peer", "call_remote", "reliable")
func set_input(dir: Vector2) -> void:
	if not Net.is_server() or not Net.sender_owns(self):
		return
	if not dir.is_finite():  # NaN or INF would poison the synced position
		return
	_input = dir.limit_length(1.0)


func _read_input() -> Vector2:
	var dir := Input.get_vector(&"move_left", &"move_right", &"move_up", &"move_down")
	if dir == Vector2.ZERO and Input.is_mouse_button_pressed(MOUSE_BUTTON_LEFT):
		# Phones: touch (emulated as mouse) and hold to walk toward the finger.
		var to := get_global_mouse_position() - global_position
		if to.length() > 12.0 and not _over_ui():
			dir = to.normalized()
	return dir


func _over_ui() -> bool:
	return get_viewport().gui_get_hovered_control() != null
