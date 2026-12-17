extends Node
## The open world's state as plain data, for hot reload (T-20) and saves
## (T-24b, through the Persist autoload): the generator settings (seed and
## size: the terrain itself is rebuilt from them), which beacons are taken,
## where the drones are, and each explorer's place, heading, beacons and
## bumps, keyed by member id (PlayerRoster: two "Sam"s keep their own
## saves). set_state() on the server; clients follow by sync. Not saved:
## velocity, the camera mode, weather and vehicles (template extras).
##
## STATE_VERSION history (bump it and add a migrate_state step on any change):
##   1  players keyed by display name
##   2  players keyed by member id, each entry has "name"; old name-keyed
##      players move to "legacy_players" and are matched by name once

const KitUtil := preload("res://addons/bp_kit/kit_util.gd")
const KIT := "open-world"
const PlayerRoster := preload("res://addons/bp_kit/player_roster.gd")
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
	var gen = world().generator
	var things := {}
	for n in world().things.get_children():
		if n.has_method("get_state"):
			things[String(n.name)] = n.get_state()
	return {"kit": KIT, "version": VERSION,
		"generator": {"seed": gen.world_seed, "chunks": gen.chunk_count, "chunk_size": gen.chunk_size},
		"things": things, "players": roster.snapshot(world().player_nodes(), Net.is_server()),
		"legacy_players": roster.legacy.duplicate(true)}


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
	if not KitUtil.is_plain_section(state.get("things"), true) or not KitUtil.is_player_section(state.get("players")) \
			or not KitUtil.is_plain_section(state.get("legacy_players"), false):
		push_warning("WorldState: malformed things or players")
		return false
	var things: Dictionary = state.get("things") if state.get("things") != null else {}
	for id in things:
		var node: Node = world().things.get_node_or_null(NodePath(String(id)))
		if node != null and node.get_parent() == world().things and node.has_method("set_state"):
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
