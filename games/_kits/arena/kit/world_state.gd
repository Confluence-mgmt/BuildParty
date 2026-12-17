extends Node
## The arena's state as plain data, for hot reload (T-20) and persistence
## (T-24): enemies (kind, position, health), XP gems, heroes by display name.
## get_state() works on any peer; set_state() on the server replaces the
## enemies and gems (clients follow through the spawners) and gives heroes
## their saved stats when one with that name is (or later comes) online.

const KitUtil := preload("res://addons/bp_kit/kit_util.gd")
const KIT := "arena"
const VERSION := 1

var _pending_players := {}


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
	var players := {}
	for p in world().player_nodes():
		players[p.display_name] = p.get_state()
	return {"kit": KIT, "version": VERSION, "next_id": world().spawner.next_id,
		"enemies": enemies, "gems": gems, "players": players}


## Returns false (and changes nothing) on a client, for another kit's state,
## or when any part of the state is malformed.
func set_state(state: Dictionary) -> bool:
	if not Net.is_server():
		push_warning("WorldState: set_state runs on the server only")
		return false
	if not KitUtil.is_state_for(state, KIT, VERSION):
		push_warning("WorldState: not a %s v%d state" % [KIT, VERSION])
		return false
	for section in ["enemies", "gems", "players"]:
		if not KitUtil.is_plain_section(state.get(section), section != "players"):
			push_warning("WorldState: malformed %s" % section)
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
	var players: Dictionary = state.get("players") if state.get("players") != null else {}
	_pending_players = players.duplicate(true)
	_apply_pending()
	return true


## 12 for "enemy_12" or "gem_12"; 0 for an id without a numeric suffix.
static func _id_number(id: String) -> int:
	var tail := id.get_slice("_", id.get_slice_count("_") - 1)
	return tail.to_int() if tail.is_valid_int() else 0


func _process(_delta: float) -> void:
	if not _pending_players.is_empty() and Net.is_server():
		_apply_pending()


func _apply_pending() -> void:
	for p in world().player_nodes():
		if _pending_players.has(p.display_name) and _pending_players[p.display_name] is Dictionary:
			p.set_state(_pending_players[p.display_name])
			_pending_players.erase(p.display_name)

