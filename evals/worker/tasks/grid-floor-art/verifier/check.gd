extends RefCounted
## Hidden verifier: floor tiles use art/tiles/plate_metal.png, none use
## floor_stone.png, and walls still use wall_metal.png (Warmup level).


func _count(v, file: String) -> int:
	var n := 0
	for m in v.find_all(func(x: Node) -> bool: return x is MeshInstance3D):
		var mat: Material = (m as MeshInstance3D).material_override
		if mat is StandardMaterial3D and (mat as StandardMaterial3D).albedo_texture != null:
			if (mat as StandardMaterial3D).albedo_texture.resource_path.ends_with(file):
				n += 1
	return n


func run(v) -> void:
	var lm: Node = v.node("/root/LevelManager")
	if lm == null:
		v.expect("the LevelManager autoload exists", false)
		return
	lm.set("current_index", 0)
	await v.start("res://game.tscn", 10)
	var metal: int = _count(v, "art/tiles/plate_metal.png")
	var stone: int = _count(v, "art/tiles/floor_stone.png")
	var walls: int = _count(v, "art/tiles/wall_metal.png")
	v.expect("floor tiles use plate_metal.png", metal >= 9, "%d tiles" % metal)
	v.expect("no floor_stone.png tile is left", stone == 0, "%d tiles" % stone)
	v.expect("walls keep wall_metal.png", walls > 0, "%d faces" % walls)
