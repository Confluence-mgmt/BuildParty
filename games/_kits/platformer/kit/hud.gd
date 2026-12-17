extends "res://scripts/hud.gd"
## The template's HUD (hearts, coins) showing *your* player's hearts and
## coins, plus a status line: connection, players, goals.

var status: Label


func _ready() -> void:
	super()
	status = Label.new()
	status.name = "Status"
	status.add_theme_font_size_override(&"font_size", 13)
	status.add_theme_color_override(&"font_outline_color", Color(0.1, 0.1, 0.15))
	status.add_theme_constant_override(&"outline_size", 4)
	$Margin/Rows.add_child(status)


func show_player(p: Node, note: String, players: int) -> void:
	if p != null:
		_update_lives(p.hearts)
		_update_coins(p.coins)
	var goals := " | goals %d" % p.goals if p != null else ""
	status.text = "%s | players %d%s" % [note, players, goals]
