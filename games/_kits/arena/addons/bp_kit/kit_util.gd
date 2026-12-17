extends RefCounted
## Pure helpers shared by every kit (no scene tree, no Net): stable ids for
## call-outs, player names, and state comparison for tests and CI.

const MAX_NAME := 16
## Longest member id (the member id of a verified world ticket, T-24d).
const MAX_MEMBER_ID := 64


## Give a node a stable id that every peer agrees on: the node's name and its
## `bp_id` meta (T-21 call-outs point at nodes by this id).
static func tag(node: Node, id: String) -> Node:
	node.name = id
	node.set_meta(&"bp_id", id)
	return node


## The id of the grid cell (x, y) for a thing of `kind`, e.g. "coin_12_5".
static func cell_id(kind: String, x: int, y: int) -> String:
	return "%s_%d_%d" % [kind, x, y]


## A display name a client asked for: trimmed, printable, at most 16 chars.
## Empty input gives "Player N" (slot is 0-based).
static func clean_name(wanted: String, slot: int) -> String:
	var out := ""
	for ch in wanted.strip_edges():
		var code := ch.unicode_at(0)
		if code >= 32 and code != 127:
			out += ch
	out = out.strip_edges().substr(0, MAX_NAME)
	return out if not out.is_empty() else "Player %d" % (slot + 1)


## Round every float in a state tree so two peers' views compare as equal
## within `step` (positions sync as float32).
static func rounded(value: Variant, step := 0.5) -> Variant:
	match typeof(value):
		TYPE_FLOAT:
			return snappedf(value, step)
		TYPE_VECTOR2, TYPE_VECTOR3:
			return rounded(vec_to_array(value), step)
		TYPE_ARRAY:
			var arr := []
			for v in value:
				arr.append(rounded(v, step))
			return arr
		TYPE_DICTIONARY:
			var d := {}
			for k in value:
				d[k] = rounded(value[k], step)
			return d
	return value


static func vec_to_array(v: Variant) -> Array:
	if v is Vector2:
		return [v.x, v.y]
	if v is Vector3:
		return [v.x, v.y, v.z]
	return []


static func array_to_vec2(a: Variant, fallback := Vector2.ZERO) -> Vector2:
	if a is Array and a.size() >= 2:
		var v := Vector2(float(a[0]), float(a[1]))
		if v.is_finite():
			return v
	return fallback


static func array_to_vec3(a: Variant, fallback := Vector3.ZERO) -> Vector3:
	if a is Array and a.size() >= 3:
		var v := Vector3(float(a[0]), float(a[1]), float(a[2]))
		if v.is_finite():
			return v
	return fallback


## True for a state header this kit can read: kit name and version match
## exactly (version a whole number), so a foreign or broken state is refused.
static func is_state_for(state: Dictionary, kit: String, version: int) -> bool:
	var v: Variant = state.get("version")
	var whole: bool = v is int or (v is float and is_finite(v) and v == floorf(v))
	return state.get("kit") is String and state.get("kit") == kit and whole and int(v) == version


## True when `section` (a part of a saved state, e.g. "enemies") is absent or a
## Dictionary of plain entries (see is_plain_entry) under ids that are plain
## node names (no "/", ":", "%" or "..": an id can never reach outside its
## own folder of nodes). set_state() checks every section before it changes
## anything, so a bad state leaves the world as it was.
## Pass node_ids = false for a section keyed by something else (old saves
## keyed players by display name; see is_player_section for member ids).
static func is_plain_section(section: Variant, node_ids := true) -> bool:
	if section == null:
		return true
	if not section is Dictionary:
		return false
	for id in section:
		if not (id is String or id is StringName) or (node_ids and not is_node_id(String(id))) or not is_plain_entry(section[id]):
			return false
	return true


## True when `section` is absent or a Dictionary of plain entries keyed by
## member ids (is_member_id): the "players" part of a kit state (T-24b).
static func is_player_section(section: Variant) -> bool:
	if not is_plain_section(section, false):
		return false
	if section == null:
		return true
	for id in section:
		if not is_member_id(String(id)):
			return false
	return true


## A stable player id: 1 to 64 characters, letters, digits and _ - . : ~
## only, starting with a letter or digit. The party's member id fits, and so
## do Net's "peer-<id>" (keyless local server) and "local" (offline).
static func is_member_id(id: String) -> bool:
	if id.is_empty() or id.length() > MAX_MEMBER_ID:
		return false
	for i in id.length():
		var c := id.unicode_at(i)
		var alnum := (c >= 48 and c <= 57) or (c >= 65 and c <= 90) or (c >= 97 and c <= 122)
		if not alnum and (i == 0 or not char(c) in ["_", "-", ".", ":", "~"]):
			return false
	return true


## True for a non-empty, short id that is a valid node name as it stands.
static func is_node_id(id: String) -> bool:
	return not id.is_empty() and id.length() <= 64 and id.validate_node_name() == id and not id.begins_with(".")


## An entry is a Dictionary with String keys where "pos" is 2 or 3 finite
## numbers, "kind" is a short String, "name" (a player's display name) is a
## String of at most 64 characters, and every other value is a bool, an int
## or a finite float. Everything kits read with int(), float(), bool(),
## String() or array_to_vec*() is then safe.
static func is_plain_entry(entry: Variant) -> bool:
	if not entry is Dictionary:
		return false
	for key in entry:
		if not (key is String or key is StringName):
			return false
		var v: Variant = entry[key]
		match String(key):
			"pos":
				if not v is Array or v.size() < 2 or v.size() > 3:
					return false
				for n in v:
					if not _is_number(n):
						return false
			"kind":
				if not (v is String or v is StringName) or String(v).length() > 32:
					return false
			"name":
				if not (v is String or v is StringName) or String(v).length() > 64:
					return false
			_:
				if not (v is bool or _is_number(v)):
					return false
	return true


static func _is_number(v: Variant) -> bool:
	return v is int or (v is float and is_finite(v))
