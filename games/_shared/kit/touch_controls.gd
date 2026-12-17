extends CanvasLayer
## Phone controls: an on-screen stick (bottom left) that drives the move_left,
## move_right, move_up and move_down actions, and round buttons (bottom right)
## that press other actions. Multi-touch, so a thumb on the stick and one on
## a button work together. Hidden unless KitBoot.wants_touch().
##   var touch = preload("res://addons/bp_kit/touch_controls.gd").new()
##   touch.buttons = [{"action": "jump", "label": "Jump"}]
##   add_child(touch)

const STICK_RADIUS := 64.0
const KNOB_RADIUS := 28.0
const BUTTON_RADIUS := 40.0
const MARGIN := 36.0
const DEAD_ZONE := 0.2

## [{"action": "jump", "label": "Jump"}, ...], right to left.
var buttons: Array = []
## Only these stick actions are driven (a side-scroller leaves out up/down).
var stick_actions := [&"move_left", &"move_right", &"move_up", &"move_down"]

var stick := Vector2.ZERO
var _stick_finger := -1
var _button_fingers := {}  # finger index -> action
var _pad: Control


func _ready() -> void:
	layer = 50
	_pad = Control.new()
	_pad.name = "Pad"
	_pad.set_anchors_preset(Control.PRESET_FULL_RECT)
	_pad.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_pad.draw.connect(_draw_pad)
	add_child(_pad)


func stick_center() -> Vector2:
	var s := _pad.get_viewport_rect().size
	return Vector2(MARGIN + STICK_RADIUS, s.y - MARGIN - STICK_RADIUS)


func button_center(i: int) -> Vector2:
	var s := _pad.get_viewport_rect().size
	return Vector2(s.x - MARGIN - BUTTON_RADIUS - i * (BUTTON_RADIUS * 2.0 + 16.0),
		s.y - MARGIN - BUTTON_RADIUS - (i % 2) * 24.0)


func _input(event: InputEvent) -> void:
	if not visible:
		return
	if event is InputEventScreenTouch:
		var pos := _to_pad(event.position)
		if event.pressed:
			if _stick_finger < 0 and pos.distance_to(stick_center()) < STICK_RADIUS * 1.6:
				_stick_finger = event.index
				_set_stick(pos)
				get_viewport().set_input_as_handled()
				return
			for i in buttons.size():
				if pos.distance_to(button_center(i)) < BUTTON_RADIUS * 1.2:
					var action := StringName(buttons[i]["action"])
					_button_fingers[event.index] = action
					Input.action_press(action)
					get_viewport().set_input_as_handled()
					_pad.queue_redraw()
					return
		else:
			if event.index == _stick_finger:
				_stick_finger = -1
				_set_stick(stick_center())
			elif _button_fingers.has(event.index):
				Input.action_release(_button_fingers[event.index])
				_button_fingers.erase(event.index)
				_pad.queue_redraw()
	elif event is InputEventScreenDrag and event.index == _stick_finger:
		_set_stick(_to_pad(event.position))
		get_viewport().set_input_as_handled()


func _to_pad(screen_pos: Vector2) -> Vector2:
	return _pad.get_global_transform_with_canvas().affine_inverse() * screen_pos


## Move the stick to `pos` (pad coordinates) and press the move actions.
func _set_stick(pos: Vector2) -> void:
	var v := (pos - stick_center()) / STICK_RADIUS
	stick = v.limit_length(1.0)
	if stick.length() < DEAD_ZONE:
		stick = Vector2.ZERO
	_press(&"move_left", maxf(0.0, -stick.x))
	_press(&"move_right", maxf(0.0, stick.x))
	_press(&"move_up", maxf(0.0, -stick.y))
	_press(&"move_down", maxf(0.0, stick.y))
	_pad.queue_redraw()


func _press(action: StringName, strength: float) -> void:
	if not stick_actions.has(action) or not InputMap.has_action(action):
		return
	if strength > 0.0:
		Input.action_press(action, strength)
	else:
		Input.action_release(action)


func _draw_pad() -> void:
	var c := stick_center()
	_pad.draw_circle(c, STICK_RADIUS, Color(1, 1, 1, 0.14))
	_pad.draw_arc(c, STICK_RADIUS, 0.0, TAU, 48, Color(1, 1, 1, 0.45), 2.0)
	_pad.draw_circle(c + stick * STICK_RADIUS, KNOB_RADIUS, Color(1, 1, 1, 0.5))
	var font := ThemeDB.fallback_font
	for i in buttons.size():
		var b := button_center(i)
		var down := _button_fingers.values().has(StringName(buttons[i]["action"]))
		_pad.draw_circle(b, BUTTON_RADIUS, Color(1, 1, 1, 0.38 if down else 0.18))
		_pad.draw_arc(b, BUTTON_RADIUS, 0.0, TAU, 40, Color(1, 1, 1, 0.5), 2.0)
		var label := String(buttons[i].get("label", buttons[i]["action"]))
		var w := font.get_string_size(label, HORIZONTAL_ALIGNMENT_CENTER, -1, 14).x
		_pad.draw_string(font, b + Vector2(-w / 2.0, 5.0), label, HORIZONTAL_ALIGNMENT_LEFT, -1, 14,
			Color(1, 1, 1, 0.9))
