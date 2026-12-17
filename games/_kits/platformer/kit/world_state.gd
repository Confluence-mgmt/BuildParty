extends Node
## The platformer world's state as plain data, for hot reload (T-20) and
## saves (T-24b, through the Persist autoload): get_state() on any peer gives
## what it sees; set_state() on the server puts the world back (clients
## follow by sync). What persists: the level file, every level thing with a
## state (coins and hearts taken, critters stomped) and each friend's place,
## hearts, coins and goals. Not saved: velocity, crumble blocks (they grow
## back by themselves), moving platforms (they loop).
## Players are keyed by member id (PlayerRoster), so two "Sam"s keep their
## own saves and a friend who comes back gets theirs when they appear.
##
## STATE_VERSION history (bump it and add a migrate_state step on any change):
##   1  players keyed by display name
##   2  players keyed by member id, each entry has "name"; old name-keyed
##      players move to "legacy_players" and are matched by name once

const KitUtil := preload("res://addons/bp_kit/kit_util.gd")
const PlayerRoster := preload("res://addons/bp_kit/player_roster.gd")
const KIT := "platformer"
const STATE_VERSION := 2
const VERSION := STATE_VERSION

var roster := PlayerRoster.new()


func _ready() -> void:
	add_to_group(&"bp_world_state")  # how Persist finds it
	# The world's @onready vars are not set yet (children are ready first).
	world().get_node("Players").child_exiting_tree.connect(func(n: Node) -> void:
		if n.is_in_group(&"player"):
			roster.release(n))


func world() -> Node:
	return get_parent()


func get_state() -> Dictionary:
	var things := {}
	for node in world().level.stateful():
		things[String(node.name)] = node.get_state()
	return {"kit": KIT, "version": VERSION, "level": world().level_path, "things": things,
		"players": roster.snapshot(world().player_nodes(), Net.is_server()), "legacy_players": roster.legacy.duplicate(true)}


## Returns false (and changes nothing) on a client, for another kit's state,
## a different level file, or a malformed state.
func set_state(state: Dictionary) -> bool:
	if not Net.is_server():
		push_warning("WorldState: set_state runs on the server only")
		return false
	if not KitUtil.is_state_for(state, KIT, VERSION):
		push_warning("WorldState: not a %s v%d state" % [KIT, VERSION])
		return false
	var level: Variant = state.get("level", world().level_path)
	if not level is String or level != world().level_path:
		push_warning("WorldState: state is for %s, world runs %s" % [str(level), world().level_path])
		return false
	if not KitUtil.is_plain_section(state.get("things"), true) or not KitUtil.is_player_section(state.get("players")) \
			or not KitUtil.is_plain_section(state.get("legacy_players"), false):
		push_warning("WorldState: malformed things or players")
		return false
	var things: Dictionary = state.get("things") if state.get("things") != null else {}
	for id in things:
		var node: Node = world().level.get_node_or_null(NodePath(String(id)))
		if node != null and node.get_parent() == world().level and node.has_method("set_state"):
			node.set_state(things[id])
	roster.load_from(state.get("players"), state.get("legacy_players"))
	roster.bind(world().player_nodes())
	return true


## Persist calls this for a save from an older STATE_VERSION: return the
## state one version up (from_version + 1), or null when it can't.
func migrate_state(from_version: int, state: Dictionary) -> Variant:
	if state.get("kit") != KIT:
		return null
	if from_version == 1:
		var out := state.duplicate(true)
		out["version"] = 2
		out["legacy_players"] = state.get("players") if state.get("players") is Dictionary else {}
		out["players"] = {}
		return out
	# Next change: `if from_version == 2: ...` returning a version 3 state.
	return null


func _process(_delta: float) -> void:
	if Net.is_server():
		roster.bind(world().player_nodes())
