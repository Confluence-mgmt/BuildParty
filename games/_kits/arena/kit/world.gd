extends Node2D
## The arena kit's shared world (T-19): the template's ground, boulders and
## walls on every peer (seeded, so identical), one hero per friend, and a
## server-run swarm.
##   server:  godot --headless --path games/_kits/arena -- --server --port=9080 --token=T
##   client:  godot --path games/_kits/arena -- --url=ws://127.0.0.1:9080 --token=T --name=Ana
##   web:     index.html?server=ws://127.0.0.1:9080&token=T&name=Ana
##   alone:   no flags
## World state: $WorldState.

const KitBoot := preload("res://addons/bp_kit/kit_boot.gd")
const KitUtil := preload("res://addons/bp_kit/kit_util.gd")
const NetUtil := preload("res://addons/bp_net/net_util.gd")
const TouchControls := preload("res://addons/bp_kit/touch_controls.gd")
const Callout := preload("res://addons/bp_callout/callout.gd")
const PLAYER := preload("res://kit/scenes/Player.tscn")
## Heroes start in a small circle around the middle (the boulders keep clear
## of a 260 px radius there).
const SPAWN_RADIUS := 90.0

@onready var players: Node2D = $Players
@onready var spawner = $Spawner
@onready var world_state = $WorldState
@onready var status: Label = $HUD/Status
@onready var stats: Label = $HUD/Stats

var note := ""
## Test hook (T-24c): `--ci-freeze` on the server holds the whole world still
## from the first frame (heroes, enemies, gems, saws, the spawner), so a
## restored save can be compared with what friends see. Never set in play.
var ci_freeze := false


func _ready() -> void:
	spawner.setup($Enemies, $Pickups)
	ci_freeze = Net.wants_server() and Net.cli.extra.has("ci-freeze")
	if ci_freeze:
		freeze()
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
		add_child(touch)
	if Net.cli.extra.has("ci-out"):
		var driver: Node = load("res://addons/bp_kit/ci_driver.gd").new()
		driver.name = "CiDriver"
		add_child(driver)
	note = KitBoot.start()


func _setup_player(node: Node, peer_id: int, slot: int) -> void:
	# T-24d: who this hero is comes from the server (the verified world ticket),
	# never from the client; PlayerRoster restores their save by it.
	node.member_id = Net.member_of(peer_id)
	node.slot = slot
	node.spawn_point = Vector2.from_angle(slot * TAU / 6.0) * SPAWN_RADIUS
	node.position = node.spawn_point
	node.color = NetUtil.color_for_peer(peer_id)
	node.display_name = KitUtil.clean_name("", slot)
	if ci_freeze:
		node.frozen = true  # before its first tick: its saws never cut


func _process(_delta: float) -> void:
	if ci_freeze:
		freeze()  # restored enemies and gems arrive after _ready
	var me := my_player()
	status.text = "%s | players %d | enemies %d" % [note, player_count(), spawner.alive()]
	if me != null:
		stats.text = "HP %d/%d   XP %d   kills %d" % [me.health, me.max_health, me.xp, me.kills]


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


## Server: stop heroes, enemies, gems and the spawner (CI convergence check).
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
