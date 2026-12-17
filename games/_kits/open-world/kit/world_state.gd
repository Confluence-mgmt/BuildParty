extends Node
## The open world's state as plain data, for hot reload (T-20) and
## persistence (T-24): the generator settings (seed and size: the terrain
## itself is rebuilt from them), beacons, drones and explorers by display
## name. set_state() on the server; clients follow by sync.

const KitUtil := preload("res://addons/bp_kit/kit_util.gd")
const KIT := "open-world"
const VERSION := 1

var _pending_players := {}


func world() -> Node:
	return get_parent()


func get_state() -> Dictionary:
	var gen = world().generator
	var things := {}
	for n in world().things.get_children():
		if n.has_method("get_state"):
			things[String(n.name)] = n.get_state()
	var players := {}
	for p in world().player_nodes():
		players[p.display_name] = p.get_state()
	return {"kit": KIT, "version": VERSION,
		"generator": {"seed": gen.world_seed, "chunks": gen.chunk_count, "chunk_size": gen.chunk_size},
		"things": things, "players": players}


## Returns false (and changes nothing) on a client, for another kit, a state
## made for a different world (seed or size: regenerating the terrain is a
## restart, not a set_state), or a malformed state.
func set_state(state: Dictionary) -> bool:
	if not Net.is_server():
		push_warning("WorldState: set_state runs on the server only")
		return false
	if not KitUtil.is_state_for(state, KIT, VERSION):
		push_warning("WorldState: not a %s v%d state" % [KIT, VERSION])
		return false
	var want: Variant = state.get("generator", {})
	if want == null:
		want = {}
	if not KitUtil.is_plain_entry(want):
		push_warning("WorldState: malformed generator")
		return false
	var gen = world().generator
	if int(want.get("seed", gen.world_seed)) != gen.world_seed or int(want.get("chunks", gen.chunk_count)) != gen.chunk_count:
		push_warning("WorldState: state is for another world (seed or size)")
		return false
	for section in ["things", "players"]:
		if not KitUtil.is_plain_section(state.get(section), section != "players"):
			push_warning("WorldState: malformed %s" % section)
			return false
	var things: Dictionary = state.get("things") if state.get("things") != null else {}
	for id in things:
		var node: Node = world().things.get_node_or_null(NodePath(String(id)))
		if node != null and node.get_parent() == world().things and node.has_method("set_state"):
			node.set_state(things[id])
	var players: Dictionary = state.get("players") if state.get("players") != null else {}
	_pending_players = players.duplicate(true)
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
