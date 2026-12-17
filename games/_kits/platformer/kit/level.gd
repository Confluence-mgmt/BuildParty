extends Node2D
## Builds a level from the template's ASCII files (levels/level_XX.txt, same
## legend as scripts/level_loader.gd) on every peer, the same way, so every
## node has the same path everywhere. Each thing is named by its grid cell
## ("coin_12_5") and carries that as its `bp_id` meta (call-outs, T-21).
## Things the server runs use the kit's scenes in kit/scenes/ (inherited from
## the template's, with a networked script); plain tiles use the template's.

const KitUtil := preload("res://addons/bp_kit/kit_util.gd")
const TILE := 32
## char -> [kind, scene]. "P" is the spawn point; "B" (the boss) is not
## networked yet, so the kit leaves it out (see KIT.md).
const LEGEND := {
	"#": ["block", "res://scenes/Block.tscn"],
	"G": ["critter", "res://kit/scenes/Critter.tscn"],
	"D": ["door", "res://kit/scenes/Door.tscn"],
	"-": ["platform", "res://kit/scenes/MovingPlatformH.tscn"],
	"|": ["platform", "res://kit/scenes/MovingPlatformV.tscn"],
	"/": ["slope", "res://scenes/SlopeUp.tscn"],
	"\\": ["slope", "res://scenes/SlopeDown.tscn"],
	"o": ["bounce", "res://scenes/BouncePad.tscn"],
	"x": ["crumble", "res://kit/scenes/CrumbleBlock.tscn"],
	"^": ["spike", "res://scenes/Spike.tscn"],
	"s": ["saw", "res://scenes/Sawblade.tscn"],
	"c": ["coin", "res://kit/scenes/Coin.tscn"],
	"h": ["heart", "res://kit/scenes/Heart.tscn"],
}

var spawn_point := Vector2(64, 64)
var size_px := Vector2.ZERO
var skipped: Array[String] = []


## Clear and build from the level text. Returns the number of things placed.
func build(text: String) -> int:
	for child in get_children():
		remove_child(child)
		child.free()
	skipped.clear()
	var lines := text.replace("\r", "").split("\n")
	var cols := 0
	var count := 0
	for y in lines.size():
		var line: String = lines[y]
		cols = maxi(cols, line.length())
		for x in line.length():
			var c := line[x]
			var pos := Vector2(x * TILE + TILE / 2.0, y * TILE + TILE / 2.0)
			if c == "P":
				spawn_point = pos
			elif LEGEND.has(c):
				var node: Node2D = load(LEGEND[c][1]).instantiate()
				KitUtil.tag(node, KitUtil.cell_id(LEGEND[c][0], x, y))
				node.position = pos
				add_child(node)
				count += 1
			elif c != "." and c != " ":
				skipped.append(KitUtil.cell_id(c, x, y))
	size_px = Vector2(cols * TILE, lines.size() * TILE)
	if not skipped.is_empty():
		print("kit level: not networked yet, left out: ", skipped)
	return count


## Everything in the level that has its own state (critters, pickups, ...).
func stateful() -> Array[Node]:
	var out: Array[Node] = []
	for child in get_children():
		if child.has_method("get_state"):
			out.append(child)
	return out
