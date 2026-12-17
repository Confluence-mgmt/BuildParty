extends RefCounted
## Pure helpers shared by every kit (no scene tree, no Net): stable ids for
## call-outs, player names, and state comparison for tests and CI.

const MAX_NAME := 16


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
