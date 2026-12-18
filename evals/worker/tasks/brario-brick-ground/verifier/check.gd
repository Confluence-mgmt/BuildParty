extends RefCounted
## Hidden verifier: ground blocks (scripts/block.gd) draw brick.jpg, not
## ground.png; the coins still draw coin.png.


func _file(tex: Texture2D) -> String:
	if tex == null:
		return ""
	if tex is AtlasTexture and (tex as AtlasTexture).atlas != null:
		return (tex as AtlasTexture).atlas.resource_path
	return tex.resource_path


func run(v) -> void:
	await v.start()
	var gm: Node = v.node("/root/GameManager")
	if gm == null:
		v.expect("the GameManager autoload exists", false)
		return
	gm.reset_game()
	await v.wait_player(5.0)
	await v.seconds(0.3)
	var brick := 0
	var ground := 0
	var coin := 0
	for s in v.find_all(func(n: Node) -> bool: return n is Sprite2D):
		var parent: Node = s.get_parent()
		var script: Script = parent.get_script() if parent != null else null
		var f := _file((s as Sprite2D).texture)
		if script != null and script.resource_path.ends_with("scripts/block.gd"):
			if f.ends_with("assets/sprites/brick.jpg"):
				brick += 1
			elif f.ends_with("assets/sprites/ground.png"):
				ground += 1
		if f.ends_with("assets/sprites/coin.png"):
			coin += 1
	v.expect("ground blocks draw brick.jpg", brick >= 20, "%d brick blocks" % brick)
	v.expect("no ground block draws ground.png", ground == 0, "%d ground.png blocks" % ground)
	v.expect("coins keep coin.png", coin > 0, "%d coins" % coin)
