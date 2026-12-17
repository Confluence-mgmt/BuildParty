extends Label
## A name over a player's head. The player has `display_name` and `color`
## (both synced by the server); the tag reads them each frame and says "you"
## after the owner's own name.

@export var offset := Vector2(-60, -80)


func _ready() -> void:
	horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	size = Vector2(120, 20)
	position = offset
	add_theme_font_size_override(&"font_size", 13)
	add_theme_color_override(&"font_outline_color", Color(0, 0, 0, 0.85))
	add_theme_constant_override(&"outline_size", 4)


func _process(_delta: float) -> void:
	var p := get_parent()
	var me: bool = p.has_method("is_mine") and p.is_mine()
	text = String(p.get("display_name")) + (" (you)" if me else "")
	var c = p.get("color")
	if c is Color:
		add_theme_color_override(&"font_color", c.lightened(0.35))
