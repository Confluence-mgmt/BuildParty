extends Node

## Builds the whole UI look in code — NO image assets. Retro handheld palette
## (the classic Game Boy DMG 4 greens). Want a different vibe? Change the 5 colors below
## and every menu updates. Screens get this via `theme = UITheme.theme` (see screen.gd).

# --- palette (edit these to reskin everything) ---
const BG       := Color("#1B1B2F")
const DARKEST  := Color("#1B1B2F")
const DARK     := Color("#4CB944")
const LIGHT    := Color("#F2F2F2")
const LIGHTEST := Color("#F2F2F2")
const ACCENT   := Color("#FFC93C")
const DANGER   := Color("#E84855")

var theme: Theme

func _ready() -> void:
	theme = _build()

func _build() -> Theme:
	var t := Theme.new()
	t.default_font_size = 20

	# Buttons — chunky, blocky, inverts on hover for that handheld feel.
	t.set_stylebox("normal", "Button", _box(DARK, BG))
	t.set_stylebox("hover", "Button", _box(ACCENT, BG))
	t.set_stylebox("pressed", "Button", _box(LIGHTEST, BG))
	t.set_stylebox("disabled", "Button", _box(DARKEST, DARK))
	t.set_stylebox("focus", "Button", _focus_box())
	t.set_color("font_color", "Button", LIGHTEST)
	t.set_color("font_hover_color", "Button", BG)
	t.set_color("font_pressed_color", "Button", BG)
	t.set_color("font_focus_color", "Button", LIGHTEST)
	t.set_color("font_disabled_color", "Button", DARK)
	t.set_font_size("font_size", "Button", 22)

	# Panels / containers
	var panel := _box(DARKEST, LIGHT)
	t.set_stylebox("panel", "Panel", panel)
	t.set_stylebox("panel", "PanelContainer", panel)

	# Labels
	t.set_color("font_color", "Label", LIGHT)

	# Sliders (used by Settings)
	t.set_stylebox("slider", "HSlider", _flat(DARKEST))
	t.set_stylebox("grabber_area", "HSlider", _flat(LIGHT))
	t.set_stylebox("grabber_area_highlight", "HSlider", _flat(LIGHTEST))

	# CheckButton (used by Settings toggle) — keep default font colors readable
	t.set_color("font_color", "CheckButton", LIGHT)

	return t

func _box(bg: Color, border: Color) -> StyleBoxFlat:
	var s := StyleBoxFlat.new()
	s.bg_color = bg
	s.border_color = border
	s.set_border_width_all(4)
	s.set_corner_radius_all(0)        # blocky = retro
	s.content_margin_left = 16
	s.content_margin_right = 16
	s.content_margin_top = 10
	s.content_margin_bottom = 10
	return s

func _flat(bg: Color) -> StyleBoxFlat:
	var s := StyleBoxFlat.new()
	s.bg_color = bg
	s.set_corner_radius_all(0)
	s.content_margin_top = 6
	s.content_margin_bottom = 6
	return s

func _focus_box() -> StyleBoxFlat:
	var s := StyleBoxFlat.new()
	s.bg_color = Color(0, 0, 0, 0)
	s.border_color = ACCENT
	s.set_border_width_all(3)
	s.set_corner_radius_all(0)
	return s
