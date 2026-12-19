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
## T-20d: a client that loses the world (the connection closes, or the server
## misses HEARTBEAT_MISSES heartbeats) reconnects on its own: exponential
## backoff with jitter (NetUtil.reconnect_delay), a fresh world ticket before
## every try, "reconnect now" when the party page says the world is back, and
## after NetUtil.RECONNECT_LIMIT_S it stops on "The world is down. Rejoin from
## the party". A deliberate leave() or a server goodbye (a kick, a
## replacement, the world closing) is never reconnected.
## API docs: README.md next to this file.

const NetUtil := preload("net_util.gd")
## Seconds a new connection has to send its party token (T-26: Godot's 3 s default dropped slow web clients).
## T-24e: the client side uses it too (--auth-timeout=S changes it, tests only).
const AUTH_TIMEOUT_S := 15.0
## T-24e: a join that fails before it is in is tried once more, on a fresh ticket.
const JOIN_TRIES := 2
## T-24e: seconds to wait for a fresh ticket (the party page, or --ticket-from).
const TICKET_WAIT_S := 5.0
## T-24e: the web page asks the party page that opened it over this channel
## (and window.parent.postMessage when it is a frame). Same origin only.
const TICKET_CHANNEL := "bp-ticket"
## T-20d: a client asks the server for a heartbeat this often once connected...
const HEARTBEAT_S := 2.0
## ...and calls the world lost after this many unanswered ones (a hung server
## or a dead network that never closed the socket).
const HEARTBEAT_MISSES := 5
## T-20d: a reconnect counts as done (the backoff starts over next time) once
## the client stayed connected this long; a world that dies again sooner
## (T-20c's "listens, then dies") keeps the same tries and time limit.
const STABLE_S := 10.0
## T-20d: how long "Back in the world" stays up.
const BACK_SHOW_S := 3.0
## T-20d: a peer the server says goodbye to is closed this much later.
const BYE_CLOSE_S := 0.3
## T-20d: Net's banner sits above Reload's overlay (layer 128).
const BANNER_LAYER := 129
const TEXT_RECONNECTING := "Reconnecting…"
const TEXT_BACK := "Back in the world"
const TEXT_DOWN := "The world is down. Rejoin from the party"
const TEXT_REPLACED := "You are playing in another window"
## The goodbye reason when a newer connection of the same member takes the seat.
const REPLACED := "replaced by a new connection"
## T-20d: the sessionStorage key a page sets before it moves to another build
## (Reload's restart path), so the new page's first join keeps trying.
const RECONNECT_FLAG := "bp-reconnect"

## A player is in the game (server: authenticated peer; offline: you, id 1).
## Emitted on the server and in offline mode, where spawning happens.
signal player_joined(peer_id: int)
## A player left (server and offline mode).
signal player_left(peer_id: int)
## This client is connected and accepted by the server.
signal connected(my_peer_id: int)
## This client could not connect or was refused (reason: "refused", "lost", ...).
signal connection_failed(reason: String)
## This client lost the server for good: the server said goodbye (a kick, a
## replacement, the world closed), or reconnecting is off (auto_reconnect).
## T-20d: a lost world that is being reconnected fires `reconnecting` instead,
## and a reconnect that gives up fires connection_failed("world down").
signal disconnected
## T-20d: the world was lost; the next try comes in wait_s (attempt counts from 1).
signal reconnecting(attempt: int, wait_s: float)
## T-20d: back in the world after a reconnect (connected fires too).
signal reconnected(my_peer_id: int)
## T-24e (internal): a fresh ticket arrived from the party page: {"nonce", "ticket"}.
signal _web_ticket_came(answer: Dictionary)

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
## T-26c: the longest life a world ticket may claim (host env BP_WORLD_TICKET_MAX_S, else two minutes plus slack).
var _ticket_max_life := NetUtil.WORLD_TICKET_MAX_LIFE_S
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

## T-24e: where a fresh world ticket comes from, fetched right before every
## join and every retry (a ticket is never reused). A Callable that returns a
## ticket String (it may await) overrides the built-in sources:
##   web:    the page has ?fresh=1 (the party page opened it): ask that page
##           (window.parent / window.opener postMessage, BroadcastChannel
##           "bp-ticket"; T-26d: a sandboxed build reaches the page only by
##           postMessage); it
##           answers with a ticket from POST /parties/<id>/ticket.
##   native: --ticket-from=<url> (POST, Authorization: Bearer --ticket-token).
var ticket_source: Callable
## Client: what join() was asked, kept for the retry.
var _join_url := ""
var _join_tries_left := 0
## A newer join() or leave() cancels an older join still waiting for its ticket.
var _join_seq := 0
## A retry is scheduled: late failure events of the attempt that failed are ignored.
var _retry_pending := false
var _js_answer_cb: JavaScriptObject
var _web_nonce := ""

## T-20d: reconnect a lost world on its own (off: the old behaviour, disconnected fires).
var auto_reconnect := true
## T-20d: show Net's small banner (Reconnecting…, Back in the world, the world is down).
var show_banner := true
## The current reconnect episode: when it started (ticks ms), -1 when none.
var _episode_ms := -1
var _tries := 0
## When the next try is due (ticks ms), -1 when none is waiting.
var _try_at := -1
## A try is dialing: its failure schedules the next one (once).
var _attempt_open := false
## The world announced a restart (expect_restart): stay on the first backoff step.
var _restart_expected := false
var _announced := false
var _restart_expected_ms := -1
var _connected_ms := -1
var _ping_at := -1
var _heard_ms := -1
## Heartbeats sent and not answered yet (a pong resets it).
var _unanswered := 0
## The last frame's time: a client whose frames stopped (a background tab, a
## locked phone) restarts its heartbeat count instead of calling the world lost.
var _last_frame_ms := -1
## Tries since the last loss: past the limit, a fresh loss still gets one.
var _tries_since_loss := 0
## The server answered a heartbeat on this connection (only then are misses counted).
var _heartbeat_ok := false
## Why the server said goodbye ("" = it did not).
var _bye_reason := ""
## none, connecting, connected, reconnecting, down, left
var _phase := "none"
var _down_reason := ""
var _down_text := TEXT_DOWN
## The ticket of the last connection that got in (no ticket source: retries use it).
var _last_ticket := ""
## Client: nodes the server spawned here (MultiplayerSpawner.spawned): freed when the world is lost.
var _spawned: Array = []
var _js_back_cb: JavaScriptObject
var _back_party := ""
var _first_join := true
var _banner: CanvasLayer
var _banner_label: Label
var _banner_button: Button
var _banner_text := ""
var _banner_hide_at := -1
## A server peer that said goodbye to everyone: polled, then closed at _parked_until.
var _parked_peer: MultiplayerPeer
var _parked_until := -1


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
	# T-20d: heartbeats and reconnect timers run while the game is paused too.
	process_mode = Node.PROCESS_MODE_ALWAYS
	get_tree().node_added.connect(_on_node_added)
	_watch_spawners.call_deferred(get_tree().root)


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
	_close_parked_peer()  # its port must be free again
	var bind := bind_address
	if bind.is_empty():
		bind = String(cli.get("bind", NetUtil.DEFAULT_BIND))
	var peer := _new_peer()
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
			_ticket_key = PackedByteArray([0])  # fail closed: verify_ticket refuses anything but a public key
		OS.unset_environment(NetUtil.TICKET_KEY_ENV)
	if OS.has_environment(NetUtil.TICKET_MAX_LIFE_ENV):
		_ticket_max_life = NetUtil.max_life_from_env(OS.get_environment(NetUtil.TICKET_MAX_LIFE_ENV))
		OS.unset_environment(NetUtil.TICKET_MAX_LIFE_ENV)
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
## T-24e: with a ticket source (see ticket_source) a fresh ticket replaces the
## URL's before every try; a join that fails before it is in (auth timeout,
## refused, unreachable) is tried once more on a fresh ticket, then
## connection_failed fires (failure_text() says it in words).
## Named join because Object.connect is taken.
func join(url: String, token: String = "") -> Error:
	leave()
	_token = token if not token.is_empty() else NetUtil.token_from_url(url)
	_join_url = url
	_join_tries_left = JOIN_TRIES - 1
	_phase = "connecting"
	_last_ticket = NetUtil.ticket_from_url(url)
	_listen_for_world_back()
	# T-20d: a client that just moved to another build for a world restart
	# (Reload: --reconnect, or the page's sessionStorage flag) keeps trying
	# with backoff until the world is there, not just twice.
	if _first_join and _wants_reconnect_join():
		_first_join = false
		print("Net: joining after a world restart: reconnecting until it is back")
		_mode = "client"
		_was_connected = false
		_start_episode()
		_try_reconnect()
		return OK
	_first_join = false
	if not _has_ticket_source():
		return _dial(url)
	_mode = "client"
	_was_connected = false
	_dial_fresh(true)
	return OK


## T-24e: the words a player sees when a join failed (kits put it on screen).
func failure_text(reason: String) -> String:
	match reason:
		"no ticket":
			return "could not get a new ticket: open the world again from the party page"
		"bad url":
			return "could not join: bad world link"
		"world down":
			return TEXT_DOWN
	if JOIN_TRIES > 1:
		return "could not join (%s, tried twice): open the world again from the party page" % reason
	return "could not join: " + reason


## T-94: room for a busy world. Godot's 64 KiB WebSocket buffers overflowed in live
## party runs ("Buffer payload full! Dropping data.") when a browser fell behind a
## big swarm, and dropped reliable messages left clients that never caught up.
const PEER_BUFFER_BYTES := 1 << 21
const PEER_MAX_PACKETS := 16384


static func _new_peer() -> WebSocketMultiplayerPeer:
	var peer := WebSocketMultiplayerPeer.new()
	peer.inbound_buffer_size = PEER_BUFFER_BYTES
	peer.outbound_buffer_size = PEER_BUFFER_BYTES
	peer.max_queued_packets = PEER_MAX_PACKETS
	return peer


## Connects now, with the ticket in `url` (or none).
func _dial(url: String) -> Error:
	_ticket = NetUtil.ticket_from_url(url)
	var peer := _new_peer()
	var err := peer.create_client(NetUtil.url_without_token(url))
	if err != OK:
		_mode = "client"
		_join_tries_left = 0
		_fail("bad url")
		return err
	multiplayer.auth_callback = _client_auth
	# T-24e: the client's own auth window (Godot's default is 3 s: a busy browser starting the engine missed it).
	multiplayer.auth_timeout = _auth_timeout()
	multiplayer.multiplayer_peer = peer
	_mode = "client"
	_was_connected = false
	return OK


## Fetches a fresh ticket, then connects with it. first: the URL's own ticket
## may stand in when no fresh one comes (a retry never reuses one).
func _dial_fresh(first: bool) -> void:
	var seq := _join_seq
	var fresh := await _fresh_ticket()
	if seq != _join_seq or _mode != "client":
		return  # left, or joined again, while waiting
	var url := _join_url
	if not fresh.is_empty():
		url = NetUtil.url_with_ticket(url, fresh)
	elif not NetUtil.ticket_from_url(url).is_empty() and not first:
		print("Net: no fresh ticket for the retry")
		_join_tries_left = 0
		_fail("no ticket")
		return
	elif not NetUtil.ticket_from_url(url).is_empty():
		print("Net: no fresh ticket; joining with the link's")
	_dial(url)


func _auth_timeout() -> float:
	var v := String(cli.get("extra", {}).get("auth-timeout", ""))
	return clampf(float(v), 1.0, 60.0) if v.is_valid_float() else AUTH_TIMEOUT_S


func _has_ticket_source() -> bool:
	if ticket_source.is_valid():
		return true
	if OS.has_feature("web"):
		return _page_param("fresh") == "1" and _is_own_play_url(_join_url)
	return not String(cli.get("extra", {}).get("ticket-from", "")).is_empty()


## T-24e: a fresh ticket goes only to this page's own party server: a
## ws(s)://<this page's host>/play/<party> URL. A crafted link pointing the
## game at another host gets no ticket request (it would leak a live ticket).
func _is_own_play_url(url: String) -> bool:
	if not OS.has_feature("web"):
		return false
	var host: Variant = JavaScriptBridge.eval("window.location.host")
	var secure: Variant = JavaScriptBridge.eval("window.location.protocol === 'https:'")
	if host == null or String(host).is_empty():
		return false
	return NetUtil.is_play_url_on(url, String(host), bool(secure))


## A fresh world ticket, or "" when none came in TICKET_WAIT_S.
func _fresh_ticket() -> String:
	if ticket_source.is_valid():
		var t: Variant = await ticket_source.call()
		return String(t) if t != null else ""
	if OS.has_feature("web"):
		return await _web_ticket()
	return await _http_ticket()


## Native: POST --ticket-from (the party server's /parties/<id>/ticket).
func _http_ticket() -> String:
	var extra: Dictionary = cli.get("extra", {})
	var http := HTTPRequest.new()
	http.timeout = TICKET_WAIT_S
	add_child(http)
	var headers := PackedStringArray(["Content-Type: application/json"])
	var bearer := String(extra.get("ticket-token", ""))
	if not bearer.is_empty():
		headers.append("Authorization: Bearer " + bearer)
	if http.request(String(extra.get("ticket-from", "")), headers, HTTPClient.METHOD_POST, "{}") != OK:
		http.queue_free()
		return ""
	var res: Array = await http.request_completed
	http.queue_free()
	if res[0] != HTTPRequest.RESULT_SUCCESS or res[1] < 200 or res[1] >= 300:
		print("Net: ticket fetch failed (result %d, HTTP %d)" % [res[0], res[1]])
		return ""
	var body: Variant = JSON.parse_string((res[3] as PackedByteArray).get_string_from_utf8())
	var t: Variant = body.get("ticket") if body is Dictionary else null
	return String(t) if typeof(t) == TYPE_STRING and String(t).begins_with(NetUtil.TICKET_PREFIX) else ""


## Web: ask the party page (same origin) for a fresh ticket for this member.
func _web_ticket() -> String:
	if _js_answer_cb == null:
		_js_answer_cb = JavaScriptBridge.create_callback(_on_web_ticket)
		JavaScriptBridge.get_interface("window").__bpTicketAnswer = _js_answer_cb
	var nonce := "%d-%d" % [Time.get_ticks_usec(), randi()]
	_web_nonce = nonce
	var ask := {
		"type": "bp-ticket-request",
		"v": 1,
		"nonce": nonce,
		"party": NetUtil.play_party(_join_url),
		"member": NetUtil.ticket_member(NetUtil.ticket_from_url(_join_url)),
	}
	JavaScriptBridge.eval(("(function(m,ms){var done=false,ch=null;"
		+ "function fin(t){if(done)return;done=true;window.removeEventListener('message',on);if(ch)ch.close();window.__bpTicketAnswer(m.nonce,t);}"
		+ "function take(d){if(d&&d.type==='bp-ticket'&&d.nonce===m.nonce)fin(String(d.ticket||''));}"
		+ "function on(e){if(e.origin===window.location.origin)take(e.data);}"
		+ "window.addEventListener('message',on);"
		+ "if(window.BroadcastChannel){ch=new BroadcastChannel('%s');ch.onmessage=function(e){take(e.data);};ch.postMessage(m);}"
		+ "if(window.parent&&window.parent!==window){window.parent.postMessage(m,window.location.origin);}"
		+ "if(window.opener&&window.opener!==window){window.opener.postMessage(m,window.location.origin);}"
		+ "setTimeout(function(){fin('');},ms);})(%s,%d)") % [TICKET_CHANNEL, JSON.stringify(ask), int(TICKET_WAIT_S * 1000)])
	var a: Dictionary = await _web_ticket_came
	while a.get("nonce") != nonce:
		a = await _web_ticket_came
	var t := String(a.get("ticket", ""))
	return t if t.begins_with(NetUtil.TICKET_PREFIX) else ""


func _on_web_ticket(args: Array) -> void:
	if args.size() >= 2:
		_web_ticket_came.emit({"nonce": String(args[0]), "ticket": String(args[1])})


func _page_param(key: String) -> String:
	if not OS.has_feature("web"):
		return ""
	var v: Variant = JavaScriptBridge.eval("(function(k){var h=new URLSearchParams(location.hash.slice(1));return h.has(k)?h.get(k):(new URLSearchParams(location.search).get(k)||'')})('%s')" % key.uri_encode())
	return String(v) if v != null else ""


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
	_close_parked_peer()
	var old := multiplayer.multiplayer_peer
	var park := false
	if _mode == "server" and old != null and not (old is OfflineMultiplayerPeer) and not _players.is_empty():
		# T-20d: the world closes on purpose: say goodbye, so clients do not
		# reconnect, and close BYE_CLOSE_S later (polled meanwhile), so the
		# goodbye arrives on its own and not in the same read as the close.
		for peer_id in _players:
			_say_bye(peer_id, "world closed")
		park = true
	if is_server():
		for peer_id in _players.duplicate():
			_remove_player(peer_id)
	if park:
		_parked_peer = old
		_parked_until = Time.get_ticks_msec() + int(BYE_CLOSE_S * 1000.0)
	elif old != null and not (old is OfflineMultiplayerPeer):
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
	_join_seq += 1
	_retry_pending = false
	_end_episode()
	_attempt_open = false
	_restart_expected = false
	_bye_reason = ""
	_phase = "none"
	_spawned.clear()
	_set_banner("")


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
	var result := NetUtil.check_join(_expected_token, data, _ticket_key, _party_id, -1, _ticket_max_life)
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
		# T-20d: a goodbye first, so the old window does not reconnect and kick this one back.
		_say_bye(old, REPLACED)
		_remove_player(old)
		_refuse(old, REPLACED, true)
		return
	_refuse(old, REPLACED)


func _seats_taken() -> int:
	return _players.size() + _approved.size()


## later: close after BYE_CLOSE_S, so the goodbye sent just before arrives on
## its own (a client that reads it in the same poll as the close drops it).
func _refuse(peer_id: int, reason: String, later := false) -> void:
	print("Net: refused peer %d: %s" % [peer_id, reason])
	_approved.erase(peer_id)
	_members.erase(peer_id)
	_refused[peer_id] = true
	var peer := multiplayer.multiplayer_peer
	if peer == null:
		return
	if not later:
		peer.disconnect_peer(peer_id)
		return
	get_tree().create_timer(BYE_CLOSE_S, true, false, true).timeout.connect(func() -> void:
		# Only on the same server peer, and only if the peer is still there.
		if multiplayer.multiplayer_peer == peer and _refused.has(peer_id) and multiplayer.get_peers().has(peer_id):
			peer.disconnect_peer(peer_id))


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
	var now := Time.get_ticks_msec()
	_connected_ms = now
	_heard_ms = now
	_ping_at = now
	_unanswered = 0
	_heartbeat_ok = false
	_attempt_open = false
	_try_at = -1
	_last_ticket = _ticket
	_phase = "connected"
	if _episode_ms >= 0:
		print("Net: back in the world after %d %s (%.1f s)" % [_tries, "try" if _tries == 1 else "tries", (now - _episode_ms) / 1000.0])
		_set_banner(TEXT_BACK, BACK_SHOW_S)
		reconnected.emit(my_id())
	else:
		_set_banner("")
	connected.emit(my_id())


func _on_connection_failed() -> void:
	_fail("unreachable")


func _on_server_disconnected() -> void:
	if _was_connected:
		_was_connected = false
		if auto_reconnect and NetUtil.reconnects_after_bye(_bye_reason):
			_lost.call_deferred("closed")
			return
		if not _bye_reason.is_empty():
			print("Net: the world closed this connection: %s" % _bye_reason)
		_mode = "none"
		_phase = "left" if not _bye_reason.is_empty() else "none"
		_end_episode()
		# A newer window of this member took the seat: say so, with a way back here.
		if _bye_reason == REPLACED:
			_set_banner(TEXT_REPLACED, -1.0, true, "Play here")
		else:
			_set_banner("")
		disconnected.emit()
	else:
		_fail("refused")


func _fail(reason: String) -> void:
	if _mode != "client":
		return
	if _episode_ms >= 0:
		# T-20d: a reconnect try failed (unreachable, refused, an auth timeout): wait, then the next.
		if _attempt_open:
			_attempt_open = false
			print("Net: reconnect try %d failed (%s)" % [_tries, reason])
			_schedule_next()
		return
	if _retry_pending:
		return
	# T-24e: not in yet (an auth timeout, a refusal, unreachable): once more, on a fresh ticket.
	# Never on the same ticket: without a ticket source only a ticketless join is retried.
	if not _was_connected and _join_tries_left > 0 and (_has_ticket_source() or NetUtil.ticket_from_url(_join_url).is_empty()):
		_join_tries_left -= 1
		print("Net: join failed (%s); trying once more%s" % [reason, " on a fresh ticket" if _has_ticket_source() else ""])
		_join_seq += 1
		_retry_pending = true
		_retry.call_deferred(_join_seq)
		return
	_mode = "none"
	_was_connected = false
	print("Net: could not join: %s" % reason)
	connection_failed.emit(reason)


func _retry(seq: int) -> void:
	if seq != _join_seq or _mode != "client":
		return
	# Swap the peer out first (its late events no longer reach us), then close it.
	var old := multiplayer.multiplayer_peer
	multiplayer.multiplayer_peer = OfflineMultiplayerPeer.new()
	if old != null and not (old is OfflineMultiplayerPeer):
		old.close()
	_retry_pending = false
	if _has_ticket_source():
		_dial_fresh(false)
	else:
		_dial(_join_url)


# --- T-20d: reconnect after a lost world ------------------------------------------
# Borrowed: exponential backoff with jitter (AWS Architecture Blog), the
# reconnect loop of Colyseus' client reconnect() and Socket.IO's Manager
# (retry with backoff, give up after a limit, a deliberate leave never
# retries), and Discord's gateway op 7 "Reconnect" for the server's hint.
# docs/features/hot-reload.md "Reconnect", decision 0020d.

## What the reconnect is doing: {phase, text, tries, reason}. phase: none,
## connecting, connected, reconnecting, down (gave up), left (the server said
## goodbye). text: what Net's banner shows ("" when nothing).
func status() -> Dictionary:
	return {"phase": _phase, "text": _banner_text, "tries": _tries, "reason": _down_reason if _phase == "down" else _bye_reason}


## True while a lost world is being reconnected (or a reconnect join is trying).
func is_reconnecting() -> bool:
	return _mode == "client" and _episode_ms >= 0 and not _was_connected


## Server: drop a player on purpose. The client gets a goodbye first, so it
## does not reconnect.
func kick(peer_id: int, reason: String = "kicked") -> void:
	if _mode != "server":
		return
	if _players.has(peer_id):
		_say_bye(peer_id, reason if not reason.is_empty() else "kicked")
		_remove_player(peer_id)
		_refuse(peer_id, reason, true)
		return
	_refuse(peer_id, reason)


func _say_bye(peer_id: int, reason: String) -> void:
	_bye.rpc_id(peer_id, reason)


## Client: the world announced a restart (Reload's _restarting). When the
## connection goes, retry at the first backoff step: it is expected back soon.
func expect_restart() -> void:
	_restart_expected = true
	_restart_expected_ms = Time.get_ticks_msec()
	if _episode_ms >= 0:
		_announced = true


## Client: drop this connection and reconnect as if the world was lost (Reload,
## when the world runs a build this client has no copy of: a failed restart
## rolls the world back to this client's build). Keeps the current episode's
## tries and time limit when it began less than STABLE_S ago. down_text: what
## the banner says if it gives up. Returns false when not connected.
func reconnect(why: String, down_text: String = "") -> bool:
	if _mode != "client" or not _was_connected:
		return false
	_was_connected = false
	_lost.call_deferred(why, down_text)
	return true


## Client: start over after "the world is down" (the banner's Rejoin button).
func rejoin() -> void:
	if _join_url.is_empty() or (_mode != "none" and _mode != "client"):
		return
	print("Net: rejoining")
	_drop_peer()
	_mode = "client"
	_was_connected = false
	_start_episode()
	_try_reconnect()


func _lost(why: String, down_text: String = "") -> void:
	if _mode != "client" or _was_connected:
		return  # left, or joined again, in the meantime
	print("Net: lost the world (%s); reconnecting" % why)
	_tries_since_loss = 0
	_drop_peer()
	_free_spawned()
	if _episode_ms < 0 or Time.get_ticks_msec() - _connected_ms >= int(STABLE_S * 1000.0):
		_start_episode()
	_down_text = down_text if not down_text.is_empty() else TEXT_DOWN
	# An announcement counts for a loss within a minute of it, not a crash much later.
	if _restart_expected and Time.get_ticks_msec() - _restart_expected_ms <= int(NetUtil.RECONNECT_LIMIT_S * 1000.0):
		_announced = true
	_restart_expected = false
	_schedule_next()


func _start_episode() -> void:
	_episode_ms = Time.get_ticks_msec()
	_tries = 0
	_tries_since_loss = 0
	_announced = _restart_expected and Time.get_ticks_msec() - _restart_expected_ms <= int(NetUtil.RECONNECT_LIMIT_S * 1000.0)
	_restart_expected = false
	_down_text = TEXT_DOWN
	_down_reason = ""
	_bye_reason = ""


func _end_episode() -> void:
	_episode_ms = -1
	_try_at = -1
	_announced = false


## Waits (backoff with jitter), then tries again; past the limit: gives up.
func _schedule_next() -> void:
	var now := Time.get_ticks_msec()
	var limit_ms := int(NetUtil.reconnect_limit(cli.get("extra", {})) * 1000.0)
	var left_ms := limit_ms - (now - _episode_ms)
	var wait_ms := int(NetUtil.reconnect_delay(_tries, randf(), _announced) * 1000.0)
	if left_ms <= 0:
		if _tries_since_loss > 0:
			_give_up()
			return
		# Lost again just past the limit (it had come back meanwhile): one more try.
	else:
		wait_ms = mini(wait_ms, left_ms)
	_try_at = now + wait_ms
	_phase = "reconnecting"
	_set_banner(TEXT_RECONNECTING)
	reconnecting.emit(_tries + 1, wait_ms / 1000.0)


func _try_reconnect() -> void:
	_try_at = -1
	_tries += 1
	_tries_since_loss += 1
	print("Net: reconnect try %d" % _tries)
	_phase = "reconnecting"
	_set_banner(TEXT_RECONNECTING)
	var seq := _join_seq
	var fresh := ""
	if _has_ticket_source():
		fresh = await _fresh_ticket()
	if seq != _join_seq or _mode != "client" or _episode_ms < 0:
		return  # left, or joined again, while waiting for the ticket
	var url := _join_url
	if not fresh.is_empty():
		url = NetUtil.url_with_ticket(url, fresh)
	elif _has_ticket_source():
		# A ticket source that gave nothing (the party page closed, or busy):
		# never reuse an old ticket where fresh ones are the rule (0024e). Wait for the next try.
		print("Net: no fresh ticket for try %d" % _tries)
		_schedule_next()
		return
	elif not _last_ticket.is_empty():
		# No ticket source at all (a native client with only its link): the
		# ticket of the last connection that got in (0020d).
		url = NetUtil.url_with_ticket(url, _last_ticket)
	# The old peer is fully gone before the new one dials (T-20c's closing-peer budget).
	_drop_peer()
	_attempt_open = true
	_dial(url)


func _give_up() -> void:
	var secs := (Time.get_ticks_msec() - _episode_ms) / 1000.0
	print("Net: the world is down; stopped after %d %s in %.0f s" % [_tries, "try" if _tries == 1 else "tries", secs])
	_drop_peer()
	_end_episode()
	_attempt_open = false
	_mode = "none"
	_phase = "down"
	_down_reason = "world down"
	_set_banner(_down_text, -1.0, true)
	connection_failed.emit("world down")


## Swaps the peer out first (its late events no longer reach us), then closes it.
func _drop_peer() -> void:
	var old := multiplayer.multiplayer_peer
	if old == null or old is OfflineMultiplayerPeer:
		return
	multiplayer.multiplayer_peer = OfflineMultiplayerPeer.new()
	old.close()


func _wants_reconnect_join() -> bool:
	if String(cli.get("extra", {}).get("reconnect", "x")) != "x":
		return true
	if not OS.has_feature("web"):
		return false
	var v: Variant = JavaScriptBridge.eval("(function(){try{var v=sessionStorage.getItem('%s');sessionStorage.removeItem('%s');return v||'';}catch(e){return '';}})()" % [RECONNECT_FLAG, RECONNECT_FLAG])
	return v != null and String(v) == "1"


func _close_parked_peer() -> void:
	if _parked_peer != null:
		_parked_peer.close()
		_parked_peer = null
		_parked_until = -1


func _process(_delta: float) -> void:
	var now := Time.get_ticks_msec()
	var paused := _last_frame_ms >= 0 and now - _last_frame_ms > int(HEARTBEAT_S * 1000.0)
	if paused and _episode_ms >= 0:
		# Time this client's frames were stopped does not count toward the limit:
		# a tab that comes back after a minute still tries before giving up.
		_episode_ms += now - _last_frame_ms
	_last_frame_ms = now
	if _parked_peer != null:
		if now >= _parked_until:
			_close_parked_peer()
		else:
			_parked_peer.poll()
	if _banner_hide_at >= 0 and now >= _banner_hide_at:
		_set_banner("")
	if _mode != "client":
		return
	if _try_at >= 0 and now >= _try_at:
		if now - _episode_ms >= int(NetUtil.reconnect_limit(cli.get("extra", {})) * 1000.0) and _tries_since_loss > 0:
			_give_up()
		else:
			_try_reconnect()
		return
	if not _was_connected:
		return
	if _episode_ms >= 0 and now - _connected_ms >= int(STABLE_S * 1000.0):
		_end_episode()  # stayed back: the next loss starts over
		_tries = 0
	if paused:
		# This client's own frames stopped (a background tab, a locked phone):
		# its pings were never sent, so nothing was missed. Count afresh.
		_unanswered = 0
		_ping_at = now
	if now >= _ping_at:
		_ping_at = now + int(HEARTBEAT_S * 1000.0)
		# Missed heartbeats are pings sent and never answered, not wall time.
		if _heartbeat_ok and _unanswered >= HEARTBEAT_MISSES:
			_heartbeat_lost()
			return
		_unanswered += 1
		_ping.rpc_id(1)


func _heartbeat_lost() -> void:
	var why := "no heartbeat answered for %d s" % int(HEARTBEAT_S * HEARTBEAT_MISSES)
	_was_connected = false
	if auto_reconnect:
		_lost.call_deferred(why)
		return
	print("Net: lost the world (%s)" % why)
	_drop_peer()
	_end_episode()
	_mode = "none"
	_phase = "none"
	disconnected.emit()


@rpc("any_peer", "call_remote", "unreliable")
func _ping() -> void:
	if _mode == "server" and _players.has(sender()):
		_pong.rpc_id(sender())


@rpc("authority", "call_remote", "unreliable")
func _pong() -> void:
	if _mode == "client":
		_heard_ms = Time.get_ticks_msec()
		_unanswered = 0
		_heartbeat_ok = true


## The server ends this connection on purpose: do not reconnect.
@rpc("authority", "call_remote", "reliable")
func _bye(reason: String) -> void:
	if _mode == "client":
		_bye_reason = reason.left(200) if not reason.is_empty() else "left"


# Nodes the server spawned on this client: freed when the world is lost, so
# the next world's spawns (new peer ids, maybe the same node names) start clean.
func _on_node_added(node: Node) -> void:
	if node is MultiplayerSpawner:
		_watch_spawner(node)


func _watch_spawners(root: Node) -> void:
	for n in root.find_children("*", "MultiplayerSpawner", true, false):
		_watch_spawner(n)


func _watch_spawner(spawner: MultiplayerSpawner) -> void:
	if not spawner.spawned.is_connected(_on_spawned):
		spawner.spawned.connect(_on_spawned)


func _on_spawned(node: Node) -> void:
	if _mode != "client":
		return
	if _spawned.size() > 512:
		_spawned = _spawned.filter(func(n: Variant) -> bool: return is_instance_valid(n))
	_spawned.append(node)


func _free_spawned() -> void:
	for n in _spawned:
		if is_instance_valid(n) and (n as Node).is_inside_tree():
			(n as Node).queue_free()
	_spawned.clear()


## Web: the party page says the world is back (it saw the party's game go to
## running, or its version or restarts change): try now instead of waiting.
func _listen_for_world_back() -> void:
	if not OS.has_feature("web"):
		return
	var party := NetUtil.play_party(_join_url)
	if party.is_empty() or not _is_own_play_url(_join_url) or party == _back_party:
		return
	_back_party = party
	if _js_back_cb == null:
		_js_back_cb = JavaScriptBridge.create_callback(_on_world_back)
		JavaScriptBridge.get_interface("window").__bpWorldBack = _js_back_cb
	JavaScriptBridge.eval(("(function(p){if(window.__bpWorldBackOff)window.__bpWorldBackOff();var ch=null;"
		+ "function take(d){if(d&&d.type==='bp-world-back'&&d.party===p)window.__bpWorldBack(p);}"
		+ "function on(e){if(e.origin===window.location.origin)take(e.data);}"
		+ "window.addEventListener('message',on);"
		+ "if(window.BroadcastChannel){ch=new BroadcastChannel('%s');ch.onmessage=function(e){take(e.data);};}"
		+ "window.__bpWorldBackOff=function(){window.removeEventListener('message',on);if(ch)ch.close();};})(%s)") % [TICKET_CHANNEL, JSON.stringify(party)])


func _on_world_back(args: Array) -> void:
	if args.is_empty() or String(args[0]) != _back_party:
		return
	if _mode == "client" and _try_at >= 0:
		print("Net: the party says the world is back; trying now")
		_try_at = Time.get_ticks_msec()


# --- banner -------------------------------------------------------------------------

func _set_banner(text: String, hide_after_s: float = -1.0, with_button := false, button_text := "Rejoin") -> void:
	_banner_text = text
	_banner_hide_at = Time.get_ticks_msec() + int(hide_after_s * 1000.0) if hide_after_s > 0.0 else -1
	if not show_banner or _mode == "server" or DisplayServer.get_name() == "headless":
		if _banner != null:
			_banner.visible = false
		return
	if text.is_empty():
		if _banner != null:
			_banner.visible = false
		return
	if _banner == null:
		_banner = CanvasLayer.new()
		_banner.layer = BANNER_LAYER
		_banner.process_mode = Node.PROCESS_MODE_ALWAYS
		# Under the games' top HUD line, on a solid card so it reads over any world.
		var box := PanelContainer.new()
		box.set_anchors_and_offsets_preset(Control.PRESET_CENTER_TOP)
		box.grow_horizontal = Control.GROW_DIRECTION_BOTH
		box.offset_top = 56.0
		var card := StyleBoxFlat.new()
		card.bg_color = Color(0.07, 0.08, 0.12, 0.94)
		card.border_color = Color(1, 1, 1, 0.18)
		card.set_border_width_all(1)
		card.set_corner_radius_all(8)
		card.set_content_margin_all(12)
		box.add_theme_stylebox_override("panel", card)
		var row := HBoxContainer.new()
		row.add_theme_constant_override("separation", 12)
		_banner_label = Label.new()
		_banner_button = Button.new()
		_banner_button.text = "Rejoin"
		_banner_button.pressed.connect(rejoin)
		row.add_child(_banner_label)
		row.add_child(_banner_button)
		box.add_child(row)
		_banner.add_child(box)
		add_child(_banner)
	_banner_label.text = text
	_banner_button.text = button_text
	_banner_button.visible = with_button
	_banner.visible = true
