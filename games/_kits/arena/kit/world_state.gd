extends Node
## The arena's state as plain data, for hot reload (T-20) and saves (T-24b,
## through the Persist autoload): enemies alive (kind, position, health), XP
## gems not yet picked up, the spawner's next id (and that the opening burst
## already came), and each hero's place, health, XP, kills and downs, keyed
## by member id (PlayerRoster: two "Sam"s keep their own saves).
## get_state() works on any peer; set_state() on the server replaces the
## enemies and gems (clients follow through the spawners) and gives heroes
## their saved stats when they are (or later come) online. Not saved: saw
## blades (rebuilt per hero), velocity, hit blinks.
##
## STATE_VERSION history (bump it and add a migrate_state step on any change):
##   1  players keyed by display name
##   2  players keyed by member id, each entry has "name"; old name-keyed
##      players move to "legacy_players" and are matched by name once

const KitUtil := preload("res://addons/bp_kit/kit_util.gd")
const KIT := "arena"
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
	var enemies := {}
	for e in world().spawner.enemy_nodes():
		if not e.is_queued_for_deletion():
			enemies[String(e.name)] = e.get_state()
	var gems := {}
	for g in world().spawner.gem_nodes():
		if not g.is_queued_for_deletion():
			gems[String(g.name)] = g.get_state()
	return {"kit": KIT, "version": VERSION, "next_id": world().spawner.next_id,
		"enemies": enemies, "gems": gems, "players": roster.snapshot(world().player_nodes(), Net.is_server()),
		"legacy_players": roster.legacy.duplicate(true)}


## Returns false (and changes nothing) on a client, for another kit's state,
## or when any part of the state is malformed.
func set_state(state: Dictionary) -> bool:
	if not Net.is_server():
		push_warning("WorldState: set_state runs on the server only")
		return false
	if not KitUtil.is_state_for(state, KIT, VERSION):
		push_warning("WorldState: not a %s v%d state" % [KIT, VERSION])
		return false
	for section in ["enemies", "gems"]:
		if not KitUtil.is_plain_section(state.get(section), true):
			push_warning("WorldState: malformed %s" % section)
			return false
	if not KitUtil.is_player_section(state.get("players")) or not KitUtil.is_plain_section(state.get("legacy_players"), false):
		push_warning("WorldState: malformed players")
		return false
	var saved_next: Variant = state.get("next_id", 1)
	if not (saved_next is int or (saved_next is float and is_finite(saved_next))):
		push_warning("WorldState: malformed next_id")
		return false
	var spawner = world().spawner
	for n in spawner.enemy_nodes() + spawner.gem_nodes():
		n.get_parent().remove_child(n)
		n.queue_free()
	var next := maxi(spawner.next_id, int(saved_next))
	var enemies: Dictionary = state.get("enemies") if state.get("enemies") != null else {}
	for id in enemies:
		var e: Dictionary = enemies[id]
		spawner.spawn_enemy(String(e.get("kind", "enemy")), KitUtil.array_to_vec2(e.get("pos")),
			float(e.get("health", -1.0)), String(id))
		next = maxi(next, _id_number(String(id)) + 1)
	var gems: Dictionary = state.get("gems") if state.get("gems") != null else {}
	for id in gems:
		var g: Dictionary = gems[id]
		spawner.drop_gem(KitUtil.array_to_vec2(g.get("pos")), int(g.get("xp", 1)), String(id), false)
		next = maxi(next, _id_number(String(id)) + 1)
	# New ids never collide with restored ones ("enemy_12" means next >= 13).
	spawner.next_id = next
	spawner._opened = true
	roster.load_from(state.get("players"), state.get("legacy_players"))
	roster.bind(world().player_nodes())
	return true


## 12 for "enemy_12" or "gem_12"; 0 for an id without a numeric suffix.
static func _id_number(id: String) -> int:
	var tail := id.get_slice("_", id.get_slice_count("_") - 1)
	return tail.to_int() if tail.is_valid_int() else 0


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
