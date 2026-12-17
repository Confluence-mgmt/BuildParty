extends RefCounted
## Shared rules for the kit's pickups (coins, hearts): the server alone
## decides who took one; `collected` syncs to everyone (on change) and every
## peer plays the pop and hides it. Hidden, not freed, so the node path stays
## valid for WorldState.set_state.


static func pop(node: Area2D, sprite: Sprite2D, base_scale: Vector2, tweens: Array) -> void:
	for t in tweens:
		if t != null:
			t.kill()
	node.set_deferred("monitoring", false)
	var t := node.create_tween()
	t.tween_property(sprite, "position:y", -18.0, 0.25).set_trans(Tween.TRANS_QUAD).set_ease(Tween.EASE_OUT)
	t.parallel().tween_property(sprite, "scale", base_scale * 1.5, 0.25)
	t.parallel().tween_property(sprite, "modulate:a", 0.0, 0.25)
	t.tween_callback(node.hide)


static func restore(node: Area2D, sprite: Sprite2D, base_scale: Vector2) -> void:
	node.show()
	node.set_deferred("monitoring", true)
	sprite.position.y = 0.0
	sprite.scale = base_scale
	sprite.modulate.a = 1.0
