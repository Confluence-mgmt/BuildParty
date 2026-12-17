extends Node
## The arena's server-side spawner (T-19): enemies arrive in a ring around a
## random hero, up to a cap; dead enemies drop XP gems. Both lists replicate
## to every peer through MultiplayerSpawners (made in setup() on every side,
## so the paths match). Names are "enemy_<n>" and "gem_<n>" (also bp_id).

const SCENES := {
	"enemy": preload("res://kit/scenes/Enemy.tscn"),
	"fast": preload("res://kit/scenes/EnemyFast.tscn"),
	"giant": preload("res://kit/scenes/EnemyGiant.tscn"),
}
const GEM := preload("res://kit/scenes/XPGem.tscn")

@export var interval := 1.2
@export var max_alive := 20
@export var opening_burst := 6
@export var ring := Vector2(260.0, 700.0)
@export var world_half_size := 1500.0
## Tests turn this off to place enemies by hand.
@export var auto_spawn := true

var frozen := false
@export var next_id := 1
var enemies: Node2D
var gems: Node2D
var _timer := 0.0
var _opened := false
var _rng := RandomNumberGenerator.new()


func setup(enemies_parent: Node2D, gems_parent: Node2D) -> void:
	enemies = enemies_parent
	gems = gems_parent
	_spawner(enemies, SCENES.values(), "EnemySpawner")
	_spawner(gems, [GEM], "GemSpawner")
	add_to_group(&"kit_freezable")
	Net.sync(self, ["next_id"], true)


func _spawner(parent: Node, scenes: Array, spawner_name: String) -> void:
	var s := MultiplayerSpawner.new()
	s.name = spawner_name
	parent.add_child(s)
	s.spawn_path = s.get_path_to(parent)
	for scene in scenes:
		s.add_spawnable_scene(scene.resource_path)


func _process(delta: float) -> void:
	if not Net.is_server() or frozen or not auto_spawn:
		return
	var heroes := get_tree().get_nodes_in_group(&"player")
	if heroes.is_empty():
		return
	if not _opened:
		_opened = true
		for i in opening_burst:
			_spawn_near(heroes[i % heroes.size()], "enemy", Vector2(ring.x, ring.x + 120.0))
	_timer += delta
	if _timer >= interval:
		_timer = 0.0
		if alive() < max_alive:
			var r := _rng.randf()
			_spawn_near(heroes[_rng.randi() % heroes.size()], "giant" if r < 0.05 else ("fast" if r < 0.3 else "enemy"), ring)


func alive() -> int:
	return enemy_nodes().size()


func enemy_nodes() -> Array[Node]:
	var out: Array[Node] = []
	for n in enemies.get_children():
		if n.is_in_group(&"enemies"):
			out.append(n)
	return out


func gem_nodes() -> Array[Node]:
	var out: Array[Node] = []
	for n in gems.get_children():
		if n.is_in_group(&"xp_gems"):
			out.append(n)
	return out


func _spawn_near(hero: Node2D, kind: String, dist: Vector2) -> Node:
	var pos := hero.global_position + Vector2.from_angle(_rng.randf() * TAU) * _rng.randf_range(dist.x, dist.y)
	var limit := world_half_size - 32.0
	return spawn_enemy(kind, pos.clamp(Vector2(-limit, -limit), Vector2(limit, limit)))


## Server: add one enemy. `id` keeps a saved name (WorldState.set_state).
func spawn_enemy(kind: String, pos: Vector2, health := -1.0, id := "") -> Node:
	var e: Node = SCENES.get(kind, SCENES["enemy"]).instantiate()
	e.name = id if not id.is_empty() else "enemy_%d" % _take_id()
	e.kind = kind if SCENES.has(kind) else "enemy"
	e.position = pos
	e.died.connect(func(dead: Node) -> void: drop_gem(dead.global_position))
	enemies.add_child(e, true)
	if health > 0.0:
		e.health = minf(health, e.max_health)
	return e


## Server: drop an XP gem. Deferred by default: enemies die inside physics
## callbacks, where adding an Area2D is not allowed.
func drop_gem(pos: Vector2, value := 1, id := "", deferred := true) -> Node:
	var g: Node = GEM.instantiate()
	g.name = id if not id.is_empty() else "gem_%d" % _take_id()
	g.xp_value = value
	g.position = pos
	if deferred:
		gems.call_deferred("add_child", g, true)
	else:
		gems.add_child(g, true)
	return g


func _take_id() -> int:
	next_id += 1
	return next_id - 1
