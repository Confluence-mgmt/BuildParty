extends Node
## mp-smoke's WorldState (T-19 contract, used by T-24 persistence and T-20 hot
## reload): everything that should survive a restart, as one Dictionary.
## The shared counter is saved, and each friend's place keyed by their member
## id (T-24d: the server's word from the verified world ticket, never the
## client's), so two friends never share a place and one who comes back
## stands where they left.
##
## STATE_VERSION history (the example for migrations):
##   1  {"bumps": int}
##   2  {"counter": int}  (renamed; migrate_state(1, ...) upgrades old saves)
##      + optional "places": {member id: [x, y]} (T-24d; absent when nobody
##      is known; older saves have none, older builds ignore it, so no new
##      version)

const STATE_VERSION := 2
const NetUtil := preload("res://addons/bp_net/net_util.gd")
## Most places kept; the ones not seen the longest go first.
const MAX_PLACES := 32

@onready var counter = $"../Counter"
@onready var players: Node = $"../Players"

## member id -> Vector2, for friends who left (online ones are read live).
var _places := {}


func _ready() -> void:
	add_to_group(&"bp_world_state")
	players.child_exiting_tree.connect(_keep_place)


func get_state() -> Dictionary:
	var places := {}
	for id in _places:
		places[id] = [_places[id].x, _places[id].y]
	for p in players.get_children():
		var id := _member(p)
		if not id.is_empty():
			places[id] = [p.position.x, p.position.y]
	var state := {"counter": int(counter.value)}
	if not places.is_empty():
		state["places"] = places  # absent when nobody is known: the T-24 shape stays as it was
	return state


## Authority only: the value syncs to clients from there. Returns false (and
## changes nothing) for malformed data.
func set_state(state: Dictionary) -> bool:
	var loaded := {}
	var raw: Variant = state.get("places", {})
	if not raw is Dictionary:
		return false
	for id in raw:
		var v: Variant = raw[id]
		if not NetUtil.is_member_id(String(id)) or not v is Array or v.size() != 2 \
				or not (v[0] is float or v[0] is int) or not (v[1] is float or v[1] is int):
			return false
		loaded[String(id)] = Vector2(float(v[0]), float(v[1]))
	counter.value = maxi(int(state.get("counter", 0)), 0)
	_places = loaded
	for p in players.get_children():
		var place: Variant = _places.get(_member(p))
		if place is Vector2:
			p.position = place
	return true


## Where `member` left off, or null. A square of theirs still here counts
## (a reconnect: Net drops the old peer, but its square is freed only at the
## end of the frame, after the new one may have spawned).
func place_of(member: String) -> Variant:
	for p in players.get_children():
		if _member(p) == member:
			return p.position
	return _places.get(member)


## from_version -> from_version + 1, or null when the shape is unknown.
func migrate_state(from_version: int, state: Dictionary) -> Variant:
	if from_version == 1 and state.has("bumps"):
		return {"counter": int(state.bumps)}
	return null


func _keep_place(node: Node) -> void:
	if not Net.is_server():
		return
	var id := _member(node)
	if id.is_empty():
		return
	_places.erase(id)  # re-insert at the end: "seen most recently last"
	_places[id] = node.position
	while _places.size() > MAX_PLACES:
		_places.erase(_places.keys()[0])


## A player square's member id, or "" (the spawner and other children have
## none, and "peer-<id>", a keyless local server's name for a connection, is
## nobody to remember).
static func _member(node: Node) -> String:
	var v: Variant = node.get("member_id")
	return String(v) if v is String and NetUtil.is_member_id(v) and not String(v).begins_with("peer-") else ""
