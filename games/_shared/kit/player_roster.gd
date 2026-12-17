extends RefCounted
## Saved players for a kit's WorldState (T-24b), keyed by a stable member id,
## never by display name: two friends both called "Sam" keep separate saves.
## Each entry is the player's get_state() plus "name" (display only).
##
## - saved:  member id -> entry, for everyone the world has seen (online or
##   not), so a save while Ben is offline still holds Ben's coins.
## - legacy: display name -> entry, from a version 1 save (keyed by name).
##   A player with no saved entry takes the legacy entry with their name once
##   (best effort), and from then on it is kept under their member id.
##
## The server binds each player node once it knows its member id (the node's
## `member_id`, sent by the client with set_member_id): a saved entry is
## applied with set_state(), and from then on the node's live state is what
## gets saved. A second connection with an id already in use (the same
## friend in two tabs) is kept apart as "<id>~2", "<id>~3", ...

const KitUtil := preload("kit_util.gd")
## Most saved players kept; the ones not seen the longest go first.
const MAX_SAVED := 32

var saved := {}
var legacy := {}
var _bound := {}  # member id -> player node holding that entry now


## Replace everything with a loaded state's sections (already validated).
func load_from(players: Variant, legacy_players: Variant) -> void:
	saved = players.duplicate(true) if players is Dictionary else {}
	legacy = legacy_players.duplicate(true) if legacy_players is Dictionary else {}
	_bound.clear()


## Server: give every identified, unbound player node its saved state.
func bind(nodes: Array) -> void:
	_drop_gone()
	for node in nodes:
		if not is_instance_valid(node) or node.is_queued_for_deletion() or _bound.values().has(node):
			continue
		var id := String(node.get("member_id"))
		if not KitUtil.is_member_id(id):
			continue  # not identified yet
		if _bound.has(id):
			id = _free_id(id)
			node.set("member_id", id)
		_bound[id] = node
		if saved.get(id) is Dictionary:
			node.set_state(saved[id])
		elif legacy.get(String(node.get("display_name"))) is Dictionary:
			var name := String(node.get("display_name"))
			node.set_state(legacy[name])
			legacy.erase(name)


## Server: keep a leaving player's state (connect to child_exiting_tree).
func release(node: Node) -> void:
	var id := String(node.get("member_id"))
	if _bound.get(id) == node:
		_store(id, node)
		_bound.erase(id)


## Every saved player, with the live state of those online. On a client
## (authority = false) only the players it sees, from their synced fields.
func snapshot(nodes: Array, authority: bool) -> Dictionary:
	if not authority:
		var seen := {}
		for node in nodes:
			var id := String(node.get("member_id"))
			if KitUtil.is_member_id(id):
				seen[id] = _entry(node)
		return seen
	bind(nodes)
	for id in _bound:
		_store(id, _bound[id])
	return saved.duplicate(true)


func _store(id: String, node: Node) -> void:
	saved.erase(id)  # re-insert at the end: the order is "seen most recently last"
	saved[id] = _entry(node)
	while saved.size() > MAX_SAVED:
		var oldest: String = ""
		for k in saved:
			if not _bound.has(k):
				oldest = k
				break
		if oldest.is_empty():
			break
		saved.erase(oldest)


static func _entry(node: Node) -> Dictionary:
	var e: Dictionary = node.get_state()
	e["name"] = String(node.get("display_name"))
	return e


func _drop_gone() -> void:
	for id in _bound.keys():
		if not is_instance_valid(_bound[id]):
			_bound.erase(id)


func _free_id(id: String) -> String:
	var n := 2
	var base := id.substr(0, KitUtil.MAX_MEMBER_ID - 4)
	while _bound.has("%s~%d" % [base, n]):
		n += 1
	return "%s~%d" % [base, n]
