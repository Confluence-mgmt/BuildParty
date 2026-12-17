extends Node3D
## The open-world kit's shared world (T-19). Every peer generates the same
## seeded world with the template's generator (smaller than the template's
## default so a phone and a CI runner build it in seconds), then places the
## same beacons and drones, then starts its network role:
##   server:  godot --headless --path games/_kits/open-world -- --server --port=9080 --token=T
##   client:  godot --path games/_kits/open-world -- --url=ws://127.0.0.1:9080 --token=T --name=Ana
##   web:     index.html?server=ws://127.0.0.1:9080&token=T&name=Ana
##   alone:   no flags
## The server runs every explorer, drone and beacon. World state: $WorldState.

const KitBoot := preload("res://addons/bp_kit/kit_boot.gd")
const KitUtil := preload("res://addons/bp_kit/kit_util.gd")
const NetUtil := preload("res://addons/bp_net/net_util.gd")
const TouchControls := preload("res://addons/bp_kit/touch_controls.gd")
const Callout := preload("res://addons/bp_callout/callout.gd")
const Beacon := preload("res://kit/beacon.gd")
const Drone := preload("res://kit/drone.gd")
const PLAYER := preload("res://kit/scenes/Player.tscn")
const START_INDEX := 3
const SPAWN_GAP := 2.5
const BEACONS := 8
const DRONES := 3

signal ready_to_play

@onready var generator = $WorldGenerator
@onready var players: Node3D = $Players
@onready var things: Node3D = $Things
@onready var world_state = $WorldState
@onready var status: Label = $HUD/Status
@onready var stats: Label = $HUD/Stats

var note := "building the world..."
var built := false
var start_point := Vector3.ZERO
var start_forward := Vector3.FORWARD
var start_right := Vector3.RIGHT


func _ready() -> void:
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
		touch.buttons = [{"action": "jump", "label": "Jump"}, {"action": "camera_toggle", "label": "View"}]
		add_child(touch)
	if Net.cli.extra.has("ci-out"):
		var driver: Node = load("res://addons/bp_kit/ci_driver.gd").new()
		driver.name = "CiDriver"
		add_child(driver)
	await generator.regenerate()
	_place_things()
	built = true
	$WaitCamera.current = false
	note = KitBoot.start()
	ready_to_play.emit()


func _place_things() -> void:
	var road: PackedVector3Array = generator.get_road_points()
	var start: Vector3 = road[START_INDEX]
	start_forward = road[START_INDEX + 1] - start
	start_forward.y = 0.0
	start_forward = start_forward.normalized()
	start_right = start_forward.cross(Vector3.UP).normalized()
	start_point = start + start_right * 3.2 + Vector3.UP * 0.25
	# Beacon 0 sits 6 m up the road between the first two spawn spots; the
	# rest every few road points, off to the side.
	for i in BEACONS:
		var pos: Vector3
		if i == 0:
			pos = start_point + start_forward * 6.0 + start_right * (SPAWN_GAP / 2.0)
		else:
			var idx := mini(START_INDEX + 4 + i * 6, road.size() - 1)
			pos = road[idx] + start_right * (6.0 if i % 2 == 0 else -6.0)
		pos.y = generator.get_height_at(pos.x, pos.z)
		var b: Area3D = Beacon.new()
		KitUtil.tag(b, "beacon_%d" % i)
		b.position = pos
		things.add_child(b)
	for i in DRONES:
		var a: Vector3 = road[mini(START_INDEX + 12 + i * 14, road.size() - 1)]
		var c: Vector3 = road[mini(START_INDEX + 18 + i * 14, road.size() - 1)]
		var d: Node3D = Drone.new()
		KitUtil.tag(d, "drone_%d" % i)
		d.generator = generator
		d.patrol_a = a + start_right * 4.0
		d.patrol_b = c - start_right * 4.0
		d.position = d.patrol_a + Vector3.UP * Drone.HOVER
		things.add_child(d)


func _setup_player(node: Node, peer_id: int, slot: int) -> void:
	# T-24d: who this hero is comes from the server (the verified world ticket),
	# never from the client; PlayerRoster restores their save by it.
	node.member_id = Net.member_of(peer_id)
	node.slot = slot
	node.spawn_point = start_point + start_right * SPAWN_GAP * slot
	node.position = node.spawn_point
	# Face up the road: -Z is forward for Godot nodes.
	node.yaw = atan2(-start_forward.x, -start_forward.z)
	node.rotation.y = node.yaw
	node.color = NetUtil.color_for_peer(peer_id)
	node.display_name = KitUtil.clean_name("", slot)


func _unhandled_input(event: InputEvent) -> void:
	var me := my_player()
	if me == null:
		return
	if event is InputEventMouseButton and event.pressed and event.button_index == MOUSE_BUTTON_LEFT:
		Input.mouse_mode = Input.MOUSE_MODE_CAPTURED
	elif event is InputEventKey and event.pressed and event.keycode == KEY_ESCAPE:
		Input.mouse_mode = Input.MOUSE_MODE_VISIBLE
	elif event is InputEventScreenDrag:
		me.apply_touch_look(event.relative)  # drags the touch pad did not take turn the camera
	elif event.is_action_pressed(&"camera_toggle"):
		me.toggle_camera()


func _process(_delta: float) -> void:
	status.text = "%s | players %d" % [note, player_count()]
	var me := my_player()
	if me != null:
		stats.text = "beacons %d   bumps %d" % [me.beacons, me.bumps]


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


func freeze() -> void:
	for p in player_nodes():
		p.frozen = true
	for n in get_tree().get_nodes_in_group(&"kit_freezable"):
		n.frozen = true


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
