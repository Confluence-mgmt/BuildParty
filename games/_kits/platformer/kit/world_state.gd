extends Node
## The platformer world's state as plain data, for hot reload (T-20) and
## persistence (T-24): get_state() on any peer gives what it sees;
## set_state() on the server puts the world back (clients follow by sync).
## Players are keyed by display name, so a friend who rejoins under the same
## name gets their hearts, coins and place back (applied when they appear).

const KIT := "platformer"
const VERSION := 1

var _pending_players := {}


func world() -> Node:
	return get_parent()


func get_state() -> Dictionary:
	var things := {}
	for node in world().level.stateful():
		things[String(node.name)] = node.get_state()
	var players := {}
	for p in world().player_nodes():
		players[p.display_name] = p.get_state()
	return {"kit": KIT, "version": VERSION, "level": world().level_path, "things": things, "players": players}


## Returns false (and changes nothing) for another kit's state or a
## different level file.
func set_state(state: Dictionary) -> bool:
	if state.get("kit") != KIT or int(state.get("version", 0)) != VERSION:
		push_warning("WorldState: not a %s v%d state" % [KIT, VERSION])
		return false
	if state.get("level", world().level_path) != world().level_path:
		push_warning("WorldState: state is for %s, world runs %s" % [state.get("level"), world().level_path])
		return false
	var things: Dictionary = state.get("things", {})
	for id in things:
		var node: Node = world().level.get_node_or_null(NodePath(String(id)))
		if node != null and node.has_method("set_state") and things[id] is Dictionary:
			node.set_state(things[id])
	_pending_players = (state.get("players", {}) as Dictionary).duplicate(true)
	_apply_pending()
	return true


func _process(_delta: float) -> void:
	if not _pending_players.is_empty() and Net.is_server():
		_apply_pending()


func _apply_pending() -> void:
	for p in world().player_nodes():
		if _pending_players.has(p.display_name) and _pending_players[p.display_name] is Dictionary:
			p.set_state(_pending_players[p.display_name])
			_pending_players.erase(p.display_name)
