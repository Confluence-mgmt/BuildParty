extends "res://scripts/enemy.gd"
## The template's swarm enemy, run by the server (T-19): the server spawns it
## (kit/spawner.gd), walks it to the nearest hero and takes hits; when it
## dies the spawner drops an XP gem (the `died` signal). Clients get
## position, facing and health, flash when its health drops, and lose it
## when the server frees it (MultiplayerSpawner).

const KitUtil := preload("res://addons/bp_kit/kit_util.gd")

## The hero whose saw hit it last (server), for kill credit.
var last_hit_by: Node = null
var frozen := false
## Which kit scene it came from ("enemy", "fast", "giant"), for WorldState.
@export var kind := "enemy"

var _seen_health := -1.0


func _ready() -> void:
	super()
	set_meta(&"bp_id", String(name))
	add_to_group(&"kit_freezable")
	Net.sync(self, ["position", "rotation", "health", "kind"])
	_seen_health = health


func _process(delta: float) -> void:
	super(delta)
	if not Net.is_server() and health < _seen_health - 0.01:
		_flash()
	_seen_health = health


func _physics_process(delta: float) -> void:
	if not Net.is_server() or frozen:
		return
	target = _nearest_hero()
	super(delta)


func _nearest_hero() -> Node2D:
	var best: Node2D = null
	var best_d := INF
	for p in get_tree().get_nodes_in_group(&"player"):
		var d := global_position.distance_squared_to(p.global_position)
		if d < best_d:
			best_d = d
			best = p
	return best


func take_damage(amount: float, from_pos: Vector2 = Vector2.INF) -> void:
	if not Net.is_server() or health <= 0.0 or frozen:
		return
	health -= amount
	_flash()
	if from_pos != Vector2.INF:
		var away := global_position - from_pos
		if away.length() > 0.01:
			_knockback = away.normalized() * KNOCK_STRENGTH
	if health <= 0.0:
		Sfx.play("enemy_death", 0.0, 40)
		if is_instance_valid(last_hit_by) and last_hit_by.has_method("credit_kill"):
			last_hit_by.credit_kill()
		died.emit(self)
		queue_free()


func get_state() -> Dictionary:
	return {"kind": kind, "pos": KitUtil.vec_to_array(position), "health": health}

