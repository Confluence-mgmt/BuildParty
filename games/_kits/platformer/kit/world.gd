extends Node2D
## The platformer kit's shared world (T-19). Every peer builds the same level
## from levels/level_01.txt, then:
##   server:  godot --headless --path games/_kits/platformer -- --server --port=9080 --token=T
##   client:  godot --path games/_kits/platformer -- --url=ws://127.0.0.1:9080 --token=T --name=Ana
##   web:     index.html?server=ws://127.0.0.1:9080&token=T&name=Ana
##   alone:   no flags
## The server spawns one hero per friend (Net.spawn_players) and runs every
## hero, critter, pickup, crumbling block and moving platform; clients send
## input and draw what the server says. World state: $WorldState.

const KitBoot := preload("res://addons/bp_kit/kit_boot.gd")
const KitUtil := preload("res://addons/bp_kit/kit_util.gd")
const NetUtil := preload("res://addons/bp_net/net_util.gd")
const TouchControls := preload("res://addons/bp_kit/touch_controls.gd")
const Callout := preload("res://addons/bp_callout/callout.gd")
const PLAYER := preload("res://kit/scenes/Player.tscn")
## Camera zoom from the template's level_loader (< 1 shows more world).
const ZOOM := 0.6
const SPAWN_GAP := 40.0

@export_file("*.txt") var level_path := "res://levels/level_01.txt"

@onready var level = $Level
@onready var players: Node2D = $Players
@onready var camera: Camera2D = $Camera
@onready var hud = $HUD
@onready var world_state = $WorldState

var note := ""


func _ready() -> void:
	level.build(FileAccess.get_file_as_string(level_path))
	_setup_camera()
	Net.spawn_players(PLAYER, players, _setup_player)
	Net.connected.connect(func(id: int) -> void: note = "connected as %d" % id)
	Net.connection_failed.connect(func(reason: String) -> void: note = "could not join: " + reason)
	Net.disconnected.connect(func() -> void: note = "server gone")
	# T-21: point at a thing and say what's wrong (C, or a long-press on a phone).
	if not Net.wants_server():
		add_child(Callout.new())
	if KitBoot.wants_touch():
		var touch := TouchControls.new()
		touch.name = "Touch"
		touch.stick_actions = [&"move_left", &"move_right"]
		touch.buttons = [{"action": "jump", "label": "Jump"}]
		add_child(touch)
	if Net.cli.extra.has("ci-out"):
		var driver: Node = load("res://addons/bp_kit/ci_driver.gd").new()
		driver.name = "CiDriver"
		add_child(driver)
	note = KitBoot.start()
	if not Net.wants_server():
		GameManager.play_game()


func _setup_player(node: Node, peer_id: int, slot: int) -> void:
	# T-24d: who this hero is comes from the server (the verified world ticket),
	# never from the client; PlayerRoster restores their save by it.
	node.member_id = Net.member_of(peer_id)
	node.slot = slot
	node.spawn_point = level.spawn_point + Vector2(SPAWN_GAP * slot, 0)
	node.position = node.spawn_point
	node.kill_y = level.size_px.y + 200.0
	node.color = NetUtil.color_for_peer(peer_id)
	node.display_name = KitUtil.clean_name("", slot)


func _setup_camera() -> void:
	camera.zoom = Vector2(ZOOM, ZOOM)
	var half := Vector2(320.0, 180.0) / ZOOM
	camera.min_x = half.x
	camera.max_x = maxf(half.x, level.size_px.x - half.x)
	camera.fixed_y = level.size_px.y - half.y
	camera.global_position = Vector2(half.x, camera.fixed_y)


func _process(_delta: float) -> void:
	var me := my_player()
	camera.target = me
	hud.show_player(me, note, player_count())


func my_player() -> Node:
	return players.get_node_or_null(str(Net.my_id())) if Net.my_id() > 0 else null


func player_nodes() -> Array[Node]:
	var out: Array[Node] = []
	for p in players.get_children():
		if p.is_in_group(&"player"):
			out.append(p)
	return out


func player_count() -> int:
	return player_nodes().size()


## Server: stop every hero, critter and platform (CI convergence check).
func freeze() -> void:
	for p in player_nodes():
		p.frozen = true
	for n in get_tree().get_nodes_in_group(&"kit_freezable"):
		n.frozen = true


## What this peer sees: for CI checks and the web page (window.bpState).
func state() -> Dictionary:
	var positions := {}
	var members := {}
	for p in player_nodes():
		positions[String(p.name)] = KitUtil.vec_to_array(p.position)
		members[String(p.name)] = String(p.member_id)
	return {
		"mode": Net.mode(),
		"me": Net.my_id(),
		"players": positions.size(),
		"positions": positions,
		"members": members,
		"world": world_state.get_state(),
	}
