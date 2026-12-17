extends Node
## Net: the one place a BuildParty game touches networking (decision 0018).
## Register as the autoload "Net" (res://addons/bp_net/net.gd). Today it uses
## Godot's built-in WebSocketMultiplayerPeer, which works in web exports with
## stock templates; swapping to ENet or Colyseus later touches only this file.
##
## One export runs as either side:
##   server: godot --headless --path <game> -- --server --port=9080 --token=T
##           (party server's game host: also --party=<id> and the env var
##           BP_WORLD_KEY: then only signed world tickets get in, T-24d)
##   client: Net.join("wss://host/play/<party>?ticket=...")  (or ?token=T, or -- --url=...)
##   alone:  Net.start_offline()  (no server; you are peer 1 and the authority)
## The server is the authority: it owns every synced property, clients send
## requests with send_to_server() and the server checks sender_owns().
## Who a player is: member_of(peer_id), from the verified ticket on the server
## (T-24d). A client never says who it is; key saves by member_of, never by
## an RPC argument or a display name.
## API docs: README.md next to this file.

const NetUtil := preload("net_util.gd")
## Seconds a new connection has to send its party token (T-26: Godot's 3 s default dropped slow web clients).
const AUTH_TIMEOUT_S := 15.0

## A player is in the game (server: authenticated peer; offline: you, id 1).
## Emitted on the server and in offline mode, where spawning happens.
signal player_joined(peer_id: int)
## A player left (server and offline mode).
signal player_left(peer_id: int)
## This client is connected and accepted by the server.
signal connected(my_peer_id: int)
## This client could not connect or was refused (reason: "refused", "lost", ...).
signal connection_failed(reason: String)
## This client lost the server after being connected.
signal disconnected

## Parsed command line (NetUtil.parse_args): server, port, url, token,
## max_players, extra. Read it in your main scene to pick a mode.
var cli: Dictionary = {}

var _mode := "none"  # none, server, client, offline
var _expected_token := ""
var _max_players := NetUtil.DEFAULT_MAX_PLAYERS
var _token := ""
## Client: the signed world ticket from the URL (?ticket=), sent in the auth message.
var _ticket := ""
## Server: the party server's verifying key (from BP_WORLD_KEY: this party's world key, never the ticket key) and the party
## this world belongs to (--party). With a key, tickets are required.
var _ticket_key := PackedByteArray()
var _party_id := ""
## Server and offline: peer id -> member id (verified ticket, else "peer-<id>"
## on a keyless local server, "local" offline). Never from the client.
var _members: Dictionary = {}
var _players: Array[int] = []
## Server: peers whose auth the server accepted but who have not finished
## connecting yet. They count toward the cap, so a client that delays its own
## half of the handshake cannot squeeze in past max_players.
var _approved: Dictionary = {}
## Server: peers refused but not yet gone; further auth messages are ignored.
var _refused: Dictionary = {}
## Spawn slot per player (NetUtil.free_slot), handed to spawn_players' setup.
var _slots: Dictionary = {}
var _was_connected := false


func _ready() -> void:
	cli = NetUtil.parse_args(OS.get_cmdline_user_args())
	if OS.has_feature("dedicated_server"):
		cli.server = true
	multiplayer.peer_connected.connect(_on_peer_connected)
	multiplayer.peer_disconnected.connect(_on_peer_disconnected)
	multiplayer.connected_to_server.connect(_on_connected_to_server)
	multiplayer.connection_failed.connect(_on_connection_failed)
	multiplayer.server_disconnected.connect(_on_server_disconnected)
	multiplayer.peer_authenticating.connect(_on_peer_authenticating)
	multiplayer.peer_authentication_failed.connect(_on_peer_authentication_failed)


## True when this process should be the server (--server flag or a
## dedicated_server export).
func wants_server() -> bool:
	return bool(cli.get("server", false))


## Start the game server. token: the party token clients must send ("" = open,
## local play only). With BP_WORLD_KEY in the environment (the game host
## puts it there) the server takes signed world tickets for --party only, and
## the token is not used for joining. Caps players at max_players. Listens on bind_address:
## "" means --bind= from the command line, else 127.0.0.1 (T-32a: only the
## party server's /play proxy reaches it; pass "*" for every interface).
## Returns a Godot Error.
func start_server(port: int = NetUtil.DEFAULT_PORT, token: String = "",
		max_players: int = NetUtil.DEFAULT_MAX_PLAYERS, bind_address: String = "") -> Error:
	leave()
	var bind := bind_address
	if bind.is_empty():
		bind = String(cli.get("bind", NetUtil.DEFAULT_BIND))
	var peer := WebSocketMultiplayerPeer.new()
	var err := peer.create_server(port, bind)
	if err != OK:
		push_warning("Net: cannot listen on %s port %d (error %d)" % [bind, port, err])
		return err
	_expected_token = token
	# T-24d: read the verifying key once and take it out of the environment, so
	# game code and anything it starts cannot read it there.
	# A key seen once is kept for this process (leave() does not drop it), so a
	# second start_server cannot fall back to token-only joins.
	if OS.has_environment(NetUtil.TICKET_KEY_ENV):
		_ticket_key = NetUtil.ticket_key_from_env(OS.get_environment(NetUtil.TICKET_KEY_ENV))
		if _ticket_key.is_empty():
			push_error("Net: %s is set but is not a usable key: nobody can join" % NetUtil.TICKET_KEY_ENV)
			_ticket_key = PackedByteArray([0])  # fail closed: verify_ticket refuses short keys
		OS.unset_environment(NetUtil.TICKET_KEY_ENV)
	var party := String(cli.get("party", ""))
	if _party_id.is_empty() or _ticket_key.is_empty():
		_party_id = party
	if not _ticket_key.is_empty() and _party_id.is_empty():
		push_error("Net: a ticket key but no --party: nobody can join")
	_max_players = clampi(max_players, 1, NetUtil.MAX_PLAYERS_LIMIT)
	multiplayer.auth_callback = _server_auth
	# A phone (or a busy browser) can take more than Godot's default 3 s to send
	# its token after connecting; dropped peers never retry, so give them time.
	multiplayer.auth_timeout = AUTH_TIMEOUT_S
	# Clients talk only to the server: no client-to-client RPCs through it,
	# and clients do not learn each other's peer ids from it. Godot only
	# allows the change while no peer is active.
	multiplayer.multiplayer_peer = null
	multiplayer.server_relay = false
	multiplayer.multiplayer_peer = peer
	_mode = "server"
	if DisplayServer.get_name() == "headless":
		Engine.max_fps = 60  # a headless server would otherwise spin a core
	if not _ticket_key.is_empty():
		print("Net: server on %s port %d, world tickets for party %s required" % [bind, port, _party_id])
	elif token.is_empty():
		print("Net: server on %s port %d WITHOUT a party token (open to anyone)" % [bind, port])
	else:
		print("Net: server on %s port %d" % [bind, port])
	return OK


## Connect to a game server. The token comes from the argument or the URL's
## ?token= and is sent in the auth message, never in the handshake URL. A
## ?ticket= (the party's /play link) stays in the URL for the /play proxy and
## is also sent in the auth message; the game server checks it again.
## Named join because Object.connect is taken.
func join(url: String, token: String = "") -> Error:
	leave()
	_token = token if not token.is_empty() else NetUtil.token_from_url(url)
	_ticket = NetUtil.ticket_from_url(url)
	var peer := WebSocketMultiplayerPeer.new()
	var err := peer.create_client(NetUtil.url_without_token(url))
	if err != OK:
		connection_failed.emit("bad url")
		return err
	multiplayer.auth_callback = _client_auth
	multiplayer.multiplayer_peer = peer
	_mode = "client"
	_was_connected = false
	return OK


## Play alone with no server: this process is peer 1 and the authority, and
## player_joined(1) fires next frame so the same spawn code runs.
func start_offline() -> void:
	leave()
	multiplayer.multiplayer_peer = OfflineMultiplayerPeer.new()
	_mode = "offline"
	_members[1] = "local"
	_add_player.call_deferred(1)


## Close the connection or stop the server.
func leave() -> void:
	if is_server():
		for peer_id in _players.duplicate():
			_remove_player(peer_id)
	var old := multiplayer.multiplayer_peer
	if old != null and not (old is OfflineMultiplayerPeer):
		old.close()
	multiplayer.multiplayer_peer = OfflineMultiplayerPeer.new()
	multiplayer.auth_callback = Callable()
	_mode = "none"
	_players.clear()
	_approved.clear()
	_refused.clear()
	_slots.clear()
	_members.clear()
	_ticket = ""
	_was_connected = false


## "none", "server", "client" or "offline".
func mode() -> String:
	return _mode


## True on the authority: the server, or offline play.
func is_server() -> bool:
	return _mode == "server" or _mode == "offline"


## True on a connected (accepted) client.
func is_online_client() -> bool:
	return _mode == "client" and _was_connected


## This process's peer id (1 on the server and offline).
func my_id() -> int:
	return multiplayer.get_unique_id()


## Players currently in the game (authority only; clients see spawned nodes).
func players() -> Array[int]:
	return _players.duplicate()


## Who a player is (server and offline only): the member id from the
## player's verified world ticket; "peer-<id>" on a server with no ticket key
## (local play); "local" when playing offline; "" for an unknown peer or on a
## client. Key saves and per-player state by this, never by RPC arguments.
func member_of(peer_id: int) -> String:
	return String(_members.get(peer_id, ""))


## The peer playing as `member` now, or 0 (server and offline only).
func peer_of(member: String) -> int:
	for peer_id in _members:
		if _members[peer_id] == member:
			return peer_id
	return 0


## The peer that sent the RPC being handled now (0 when called locally).
func sender() -> int:
	return multiplayer.get_remote_sender_id()


## Authority check for an RPC handler: true when the caller owns the node
## (NetUtil.owner_of) or the call is local on the authority.
func sender_owns(node: Node) -> bool:
	var who := sender()
	if who == 0:
		return is_server()
	return who == NetUtil.owner_of(node)


## Ask the authority to run node.method(args). On the authority it runs now;
## on a client it is an rpc_id(1, ...), so the method needs
## @rpc("any_peer", ...) and must check sender_owns() if it matters.
func send_to_server(node: Node, method: StringName, args: Array = []) -> void:
	if is_server():
		node.callv(method, args)
	elif is_online_client():
		node.callv("rpc_id", [1, method] + args)


## Spawn helper: adds a MultiplayerSpawner under `parent` that replicates
## `scene` instances. On the authority it also adds one instance per player
## (named after the peer id, so NetUtil.owner_of works) and frees it when the
## player leaves. Call it in _ready on every side (server, client, offline).
## setup(node, peer_id, slot) runs on the authority before the node enters
## the tree: set spawn position, color, etc. there (they sync on spawn). slot
## is the player's place (0, 1, 2...); a free place is reused after a leave.
## The connections live while the spawner is in the tree (scene change, reload).
func spawn_players(scene: PackedScene, parent: Node, setup: Callable = Callable()) -> MultiplayerSpawner:
	var spawner := MultiplayerSpawner.new()
	spawner.name = "PlayerSpawner"
	parent.add_child(spawner)
	spawner.spawn_path = spawner.get_path_to(parent)
	spawner.add_spawnable_scene(scene.resource_path)
	var add := func(peer_id: int) -> void:
		if not is_server() or not is_instance_valid(parent) or parent.has_node(str(peer_id)):
			return
		var node := scene.instantiate()
		node.name = str(peer_id)
		if setup.is_valid():
			setup.call(node, peer_id, int(_slots.get(peer_id, 0)))
		parent.add_child(node, true)
	var remove := func(peer_id: int) -> void:
		if is_server() and is_instance_valid(parent) and parent.has_node(str(peer_id)):
			parent.get_node(str(peer_id)).queue_free()
	var attach := func() -> void:
		if not player_joined.is_connected(add):
			player_joined.connect(add)
		if not player_left.is_connected(remove):
			player_left.connect(remove)
	var detach := func() -> void:
		if player_joined.is_connected(add):
			player_joined.disconnect(add)
		if player_left.is_connected(remove):
			player_left.disconnect(remove)
	attach.call()
	# Handlers live only while the spawner is in the tree (re-added worlds
	# reconnect; freed worlds leave nothing behind on this autoload).
	spawner.tree_entered.connect(attach)
	spawner.tree_exiting.connect(detach)
	for peer_id in _players:
		add.call(peer_id)
	return spawner


## Sync helper: adds a MultiplayerSynchronizer child named "Sync" that copies
## `props` (see NetUtil.replication_config) from the authority (the server,
## peer 1) to every client. Call it in the node's _ready on every side, before
## the node is used. on_change: send only changes.
func sync(node: Node, props: Array, on_change: bool = false) -> MultiplayerSynchronizer:
	var synchronizer := MultiplayerSynchronizer.new()
	synchronizer.name = "Sync"
	synchronizer.replication_config = NetUtil.replication_config(props, on_change)
	synchronizer.set_multiplayer_authority(1)
	node.add_child(synchronizer)
	synchronizer.root_path = synchronizer.get_path_to(node)
	return synchronizer


# --- auth -----------------------------------------------------------------

func _server_auth(peer_id: int, data: PackedByteArray) -> void:
	if _approved.has(peer_id) or _refused.has(peer_id):
		return  # one auth message per peer
	var result := NetUtil.check_join(_expected_token, data, _ticket_key, _party_id)
	if not result.ok:  # fail closed
		_refuse(peer_id, result.reason)
		return
	var member: String = result.member if not String(result.member).is_empty() else "peer-%d" % peer_id
	# One connection per member per world: a second join is a reconnect (a
	# phone that came back, or another tab), so the old peer goes first and
	# the member's hero carries on with the new one.
	var old := peer_of(member)
	if old != 0 and old != peer_id:
		_replace(old, peer_id, member)
	if _seats_taken() >= _max_players:
		_refuse(peer_id, "party full")
		return
	_members[peer_id] = member
	_approved[peer_id] = true
	multiplayer.complete_auth(peer_id)


func _replace(old: int, by: int, member: String) -> void:
	print("Net: member %s joined again as peer %d; peer %d dropped" % [member, by, old])
	if _players.has(old):
		_remove_player(old)
	_refuse(old, "replaced by a new connection")


func _seats_taken() -> int:
	return _players.size() + _approved.size()


func _refuse(peer_id: int, reason: String) -> void:
	print("Net: refused peer %d: %s" % [peer_id, reason])
	_approved.erase(peer_id)
	_members.erase(peer_id)
	_refused[peer_id] = true
	if multiplayer.multiplayer_peer != null:
		multiplayer.multiplayer_peer.disconnect_peer(peer_id)


func _client_auth(_peer_id: int, _data: PackedByteArray) -> void:
	pass  # the server sends nothing; the client finishes in _on_peer_authenticating


func _on_peer_authenticating(peer_id: int) -> void:
	if _mode == "client" and peer_id == 1:
		multiplayer.send_auth(1, NetUtil.auth_payload(_token, _ticket))
		multiplayer.complete_auth(1)


func _on_peer_authentication_failed(peer_id: int) -> void:
	if _mode == "client":
		_fail("refused")
	else:
		_approved.erase(peer_id)
		_refused.erase(peer_id)
		_members.erase(peer_id)
		print("Net: peer %d did not authenticate" % peer_id)


# --- connection events ------------------------------------------------------

func _on_peer_connected(peer_id: int) -> void:
	if _mode != "server":
		return
	if not _approved.has(peer_id):
		_refuse(peer_id, "not approved")  # cannot happen with SceneMultiplayer auth; be safe
		return
	_approved.erase(peer_id)
	if _players.size() >= _max_players:
		_refuse(peer_id, "party full")
		return
	_add_player(peer_id)


func _on_peer_disconnected(peer_id: int) -> void:
	_approved.erase(peer_id)
	_refused.erase(peer_id)
	if _mode == "server" and _players.has(peer_id):
		_remove_player(peer_id)
	_members.erase(peer_id)


func _remove_player(peer_id: int) -> void:
	_players.erase(peer_id)
	_slots.erase(peer_id)
	if _mode == "server":
		print("Net: player %d left" % peer_id)
	player_left.emit(peer_id)
	if _mode == "server":
		_members.erase(peer_id)  # after the signal: leave handlers may still ask who it was


func _add_player(peer_id: int) -> void:
	if _players.has(peer_id):
		return
	_slots[peer_id] = NetUtil.free_slot(_slots.values())
	_players.append(peer_id)
	if _mode == "server":
		print("Net: player %d joined" % peer_id)
	player_joined.emit(peer_id)


func _on_connected_to_server() -> void:
	_was_connected = true
	connected.emit(my_id())


func _on_connection_failed() -> void:
	_fail("unreachable")


func _on_server_disconnected() -> void:
	if _was_connected:
		_was_connected = false
		_mode = "none"
		disconnected.emit()
	else:
		_fail("refused")


func _fail(reason: String) -> void:
	if _mode != "client":
		return
	_mode = "none"
	_was_connected = false
	connection_failed.emit(reason)
