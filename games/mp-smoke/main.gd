extends Node2D
## mp-smoke world: picks a mode from the command line (or the page URL on the
## web), spawns one square per player and hosts the shared counter.
##   server: godot --headless --path games/mp-smoke -- --server --port=9080 --token=T
##   client: godot --path games/mp-smoke -- --url=ws://127.0.0.1:9080 --token=T
##           (party worlds: --url=ws://.../?ticket=<world ticket>, T-24d)
##   web:    index.html?server=ws://127.0.0.1:9080&token=T
##   alone:  no flags (offline, you are the authority)

const PLAYER := preload("res://player.tscn")
const NetUtil := preload("res://addons/bp_net/net_util.gd")
const SPAWN_X := [200.0, 440.0, 140.0, 500.0, 260.0, 380.0]

@onready var counter = $Counter
@onready var status: Label = $HUD/Status

var _note := ""
var _web_state_timer := 0.0


func _ready() -> void:
	Net.spawn_players(PLAYER, $Players, _setup_player)
	Net.connected.connect(func(id: int) -> void: _note = "connected as %d" % id)
	Net.connection_failed.connect(func(reason: String) -> void: _note = "could not join: " + reason)
	Net.disconnected.connect(func() -> void: _note = "server gone")
	$HUD/Bump.pressed.connect(counter.request_bump)
	if Net.cli.extra.has("ci-out"):
		var driver: Node = load("res://ci/ci_driver.gd").new()
		driver.name = "CiDriver"
		add_child(driver)
	if Net.cli.extra.has("ci-bump-every"):  # T-24 persistence check only
		var bumper: Node = load("res://ci/bumper.gd").new()
		bumper.name = "CiBumper"
		add_child(bumper)
	_start()


func _start() -> void:
	var url: String = Net.cli.url
	var token: String = Net.cli.token
	if OS.has_feature("web"):
		url = _page_param("server")
		token = _page_param("token")
	if Net.wants_server():
		Net.start_server(Net.cli.port, token, Net.cli.max_players)
		_note = "server on port %d" % Net.cli.port
	elif not url.is_empty():
		Net.join(url, token)
		_note = "joining " + url.get_slice("?", 0)
	else:
		Net.start_offline()
		_note = "offline (add ?server=ws://host:port&token=... to join)"


func _setup_player(node, peer_id: int, slot: int) -> void:
	node.position = Vector2(SPAWN_X[slot % SPAWN_X.size()], 120.0 + 40.0 * float(slot / SPAWN_X.size()))
	node.color = NetUtil.color_for_peer(peer_id)
	# T-24d: the server says who this is (the verified ticket); a friend who
	# comes back stands where they left.
	node.member_id = Net.member_of(peer_id)
	var place: Variant = $WorldState.place_of(node.member_id)
	if place is Vector2:
		node.position = place


func _unhandled_input(event: InputEvent) -> void:
	if event.is_action_pressed(&"bump"):
		counter.request_bump()


func _process(delta: float) -> void:
	status.text = "%s | players %d | counter %d" % [_note, player_count(), counter.value]
	if OS.has_feature("web"):
		_web_state_timer -= delta
		if _web_state_timer <= 0.0:
			_web_state_timer = 0.25
			JavaScriptBridge.eval("window.bpState = %s;" % JSON.stringify(state()))


func player_count() -> int:
	return get_tree().get_nodes_in_group(&"player").size()


## What this process sees: for CI checks and the web page (window.bpState).
func state() -> Dictionary:
	var players := {}
	var members := {}
	for p in get_tree().get_nodes_in_group(&"player"):
		players[String(p.name)] = [p.position.x, p.position.y]
		members[String(p.name)] = p.member_id
	return {
		"mode": Net.mode(),
		"me": Net.my_id(),
		"connected": Net.is_online_client() or Net.is_server(),
		"players": players.size(),
		"positions": players,
		"members": members,
		"counter": counter.value,
	}


func _page_param(key: String) -> String:
	var v = JavaScriptBridge.eval("(function(k){var h=new URLSearchParams(location.hash.slice(1));return h.has(k)?h.get(k):(new URLSearchParams(location.search).get(k)||'')})('%s')" % key)
	return String(v) if v != null else ""
