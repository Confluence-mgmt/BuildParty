extends "res://scripts/door.gd"
## The template's exit door, shared (T-19): reaching it counts a goal for
## that player and sends them back to their start; the door stays open for
## everyone (the shared world is one level; changing levels is a live edit).


func _on_body_entered(body: Node) -> void:
	if Net.is_server() and body.has_method("reached_goal") and not body.get("frozen"):
		Sfx.play("level_complete")
		body.reached_goal()
