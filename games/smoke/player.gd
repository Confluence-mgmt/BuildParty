extends Node2D
## The smoke scene's one moving sprite. It drifts right on its own and moves
## faster while the "move_right" action is held. Wraps at the screen edge.

const IDLE_SPEED := 60.0
const SPEED := 240.0
const WIDTH := 640.0


func _process(delta: float) -> void:
	step(delta, Input.is_action_pressed("move_right"))


func step(delta: float, pressed: bool) -> void:
	var speed := SPEED if pressed else IDLE_SPEED
	position.x = wrapf(position.x + speed * delta, 0.0, WIDTH)
