extends RefCounted
## Pure helpers behind the Net autoload (net.gd): command-line parsing, party
## token handling, auth payloads and replication configs. No scene tree, no
## sockets, so GUT tests cover all of it. Source of truth:
## games/_shared/net/. Games get a copy in addons/bp_net/
## (scripts/game/sync_net.py); never edit the copy.

## Bumped when the Net wire format changes; the server refuses other versions.
const PROTOCOL := 1
const DEFAULT_PORT := 9080
const DEFAULT_MAX_PLAYERS := 6


## Parses command-line user args (after `--`). Known flags:
##   --server            run as the game server (also: the dedicated_server feature)
##   --port=N            server port (default DEFAULT_PORT)
##   --url=ws://...      server URL for a client
##   --token=T           party token (server: expected; client: sent)
##   --max-players=N     server cap (default DEFAULT_MAX_PLAYERS)
## Any other --key=value or --flag lands in "extra" (value "" for a bare flag).
static func parse_args(args: PackedStringArray) -> Dictionary:
	var out := {
		"server": false,
		"port": DEFAULT_PORT,
		"url": "",
		"token": "",
		"max_players": DEFAULT_MAX_PLAYERS,
		"extra": {},
	}
	for arg in args:
		if not arg.begins_with("--"):
			continue
		var body := arg.substr(2)
		var key := body
		var value := ""
		var eq := body.find("=")
		if eq >= 0:
			key = body.substr(0, eq)
			value = body.substr(eq + 1)
		match key:
			"server":
				out.server = true
			"port":
				if value.is_valid_int() and int(value) > 0 and int(value) < 65536:
					out.port = int(value)
			"url":
				out.url = value
			"token":
				out.token = value
			"max-players":
				if value.is_valid_int() and int(value) > 0:
					out.max_players = int(value)
			_:
				out.extra[key] = value
	if out.token.is_empty() and not out.url.is_empty():
		out.token = token_from_url(out.url)
	return out


## The `token` query parameter of a URL, URL-decoded, or "".
static func token_from_url(url: String) -> String:
	var q := url.find("?")
	if q < 0:
		return ""
	var query := url.substr(q + 1)
	var hash := query.find("#")
	if hash >= 0:
		query = query.substr(0, hash)
	for pair in query.split("&", false):
		var eq := pair.find("=")
		var key := pair if eq < 0 else pair.substr(0, eq)
		if key == "token":
			return "" if eq < 0 else pair.substr(eq + 1).uri_decode()
	return ""


## The URL with its `token` query parameter removed, so the token never
## travels in the WebSocket handshake (it goes in the auth message instead).
static func url_without_token(url: String) -> String:
	var q := url.find("?")
	if q < 0:
		return url
	var base := url.substr(0, q)
	var query := url.substr(q + 1)
	var frag := ""
	var hash := query.find("#")
	if hash >= 0:
		frag = query.substr(hash)
		query = query.substr(0, hash)
	var kept: PackedStringArray = []
	for pair in query.split("&", false):
		var key := pair.get_slice("=", 0)
		if key != "token":
			kept.append(pair)
	if kept.is_empty():
		return base + frag
	return base + "?" + "&".join(kept) + frag


## Constant-time string compare (same length check leaks only the length).
static func tokens_equal(a: String, b: String) -> bool:
	var x := a.to_utf8_buffer()
	var y := b.to_utf8_buffer()
	if x.size() != y.size():
		return false
	var diff := 0
	for i in x.size():
		diff |= x[i] ^ y[i]
	return diff == 0


## What a client sends the server right after connecting.
static func auth_payload(token: String) -> PackedByteArray:
	return JSON.stringify({"v": PROTOCOL, "token": token}).to_utf8_buffer()


## Server side: "" when the auth payload is acceptable, else a short reason.
## An empty expected token means an open server (local play and tests only).
static func check_auth(expected: String, payload: PackedByteArray) -> String:
	if payload.size() > 4096:
		return "auth too large"
	var data = JSON.parse_string(payload.get_string_from_utf8())
	if typeof(data) != TYPE_DICTIONARY:
		return "auth not JSON"
	if int(data.get("v", -1)) != PROTOCOL:
		return "protocol mismatch"
	var token = data.get("token", "")
	if typeof(token) != TYPE_STRING:
		return "bad token"
	if expected.is_empty():
		return ""
	if not tokens_equal(expected, token):
		return "bad token"
	return ""


## A SceneReplicationConfig for a synchronizer whose root is the node itself.
## props: "position", "rotation", or "Child:prop" for a child's property.
## on_change: send only when the value changes (good for counters, names);
## otherwise send every sync tick (good for things that move).
static func replication_config(props: Array, on_change := false) -> SceneReplicationConfig:
	var config := SceneReplicationConfig.new()
	for p in props:
		var text := String(p)
		var path := NodePath(text if text.contains(":") else ":" + text)
		config.add_property(path)
		config.property_set_spawn(path, true)
		config.property_set_replication_mode(path,
			SceneReplicationConfig.REPLICATION_MODE_ON_CHANGE if on_change
			else SceneReplicationConfig.REPLICATION_MODE_ALWAYS)
	return config


## A stable, bright color per peer id, so friends tell each other apart.
static func color_for_peer(peer_id: int) -> Color:
	var hue := fposmod(float(peer_id % 9973) * 0.61803398875, 1.0)
	return Color.from_hsv(hue, 0.65, 0.95)


## The peer that owns a node: its "peer_id" meta, else its name as a number
## (player nodes are named after their peer id), else 1 (the server).
static func owner_of(node: Node) -> int:
	if node.has_meta("peer_id"):
		return int(node.get_meta("peer_id"))
	var n := String(node.name)
	return int(n) if n.is_valid_int() else 1
