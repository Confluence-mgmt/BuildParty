extends RefCounted
## Hidden verifier: a visible "Level N" that follows GameManager.current_level.

func _start(v) -> Node2D:
	await v.start()
	var gm: Node = v.node("/root/GameManager")
	if gm == null:
		v.expect("the GameManager autoload exists", false)
		return null
	gm.reset_game()  # what Start on the main menu does
	return await v.wait_player(5.0)


func run(v) -> void:
	var p: Node2D = await _start(v)
	v.expect("the level starts with a player", p != null)
	if p == null:
		return
	await v.seconds(0.3)
	v.expect("the HUD shows Level 1", v.text_matching("(?i)\\blevel\\s*1\\b") != "", "texts: %s" % [v.texts()])
	v.node("/root/GameManager").next_level()
	await v.wait_player(5.0)
	await v.seconds(0.5)
	v.expect("after the next level it shows Level 2", v.text_matching("(?i)\\blevel\\s*2\\b") != "", "texts: %s" % [v.texts()])
