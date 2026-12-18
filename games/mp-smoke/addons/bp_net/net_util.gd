extends RefCounted
## Pure helpers behind the Net autoload (net.gd): command-line parsing, party
## token handling, auth payloads and replication configs. No scene tree, no
## sockets, so GUT tests cover all of it. Source of truth:
## games/_shared/net/. Games get a copy in addons/bp_net/
## (scripts/game/sync_net.py); never edit the copy.

## Bumped when the Net wire format changes; the server refuses other versions.
## 2 (T-24d): the client sends its signed world ticket (or, on a server with no
## ticket key, the party token); there is no member field: the server derives
## who a player is from the verified ticket.
const PROTOCOL := 2
const DEFAULT_PORT := 9080
const DEFAULT_MAX_PLAYERS := 6
## Upper bound for --max-players (the party cap is 6; leave room for spectators).
const MAX_PLAYERS_LIMIT := 16
const MAX_AUTH_BYTES := 4096
## check_auth's only success value.
const AUTH_OK := "ok"
## T-32a world tickets (server/auth/src/ticket.ts, never changed here):
## `bpt1.<payload>.<mac>`, both base64url; payload JSON {p: party id,
## m: member id, e: expiry epoch s, s: source, u: "world" | "build"}; mac =
## HMAC-SHA256(key, "ticket" + NUL + payload).
const TICKET_PREFIX := "bpt1."
const TICKET_MAX_BYTES := 1024
## The only kind a game server takes (a "build" ticket opens play links, not seats).
const TICKET_USE := "world"
## Longest member id a ticket may carry (same rule as the kits' saves).
const MAX_MEMBER_ID := 64
## Env var the game host puts the verifying key in (base64url). Never on the
## command line (other processes can read it) and never in an export.
const TICKET_KEY_ENV := "BP_WORLD_KEY"


## Parses command-line user args (after `--`). Known flags:
##   --server            run as the game server (also: the dedicated_server feature;
##                       --server=false is ignored)
##   --port=N            server port (default DEFAULT_PORT)
##   --url=ws://...      server URL for a client
##   --token=T           party token (server: expected; client: sent)
##   --max-players=N     server cap (default DEFAULT_MAX_PLAYERS, at most MAX_PLAYERS_LIMIT)
##   --party=ID          server: the party whose world tickets it takes (T-24d)
## Any other --key=value or --flag lands in "extra" (value "" for a bare flag).
## T-32a: game servers listen on loopback only; the party server's /play proxy
## is the way in. Hosts that are reached directly (Edgegap) pass --bind=*.
const DEFAULT_BIND := "127.0.0.1"


static func parse_args(args: PackedStringArray) -> Dictionary:
	var out := {
		"server": false,
		"port": DEFAULT_PORT,
		"url": "",
		"token": "",
		"max_players": DEFAULT_MAX_PLAYERS,
		"bind": DEFAULT_BIND,
		"party": "",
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
				# A bare --server (or --server=true); --server=false stays a client.
				out.server = eq < 0 or value == "true"
			"port":
				if value.is_valid_int() and int(value) > 0 and int(value) < 65536:
					out.port = int(value)
			"url":
				out.url = value
			"token":
				out.token = value
			"bind":
				# T-32a: "127.0.0.1" (default), "*" for every interface (the Edgegap image), or one address.
				if not value.is_empty():
					out.bind = value
			"party":
				out.party = value
			"max-players":
				if value.is_valid_int() and int(value) > 0:
					out.max_players = mini(int(value), MAX_PLAYERS_LIMIT)
			_:
				out.extra[key] = value
	if out.token.is_empty() and not out.url.is_empty():
		out.token = token_from_url(out.url)
	return out


## The `token` query parameter of a URL, URL-decoded, or "".
static func token_from_url(url: String) -> String:
	return query_param(url, "token")


## The `ticket` query parameter of a URL (the party's /play link carries the
## member's signed world ticket there; the /play proxy checks it and strips it
## before the game server, so the client also sends it in the auth message).
static func ticket_from_url(url: String) -> String:
	return query_param(url, "ticket")


## A query parameter of a URL, URL-decoded, or "".
static func query_param(url: String, name: String) -> String:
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
		if key == name:
			return "" if eq < 0 else pair.substr(eq + 1).uri_decode()
	return ""


## T-24e: the URL with its `ticket` query parameter set to `ticket` (added
## when missing, removed when `ticket` is ""). Other parameters keep their order.
static func url_with_ticket(url: String, ticket: String) -> String:
	var q := url.find("?")
	var base := url if q < 0 else url.substr(0, q)
	var query := "" if q < 0 else url.substr(q + 1)
	var frag := ""
	var hash := query.find("#")
	if hash >= 0:
		frag = query.substr(hash)
		query = query.substr(0, hash)
	elif q < 0 and base.find("#") >= 0:
		frag = base.substr(base.find("#"))
		base = base.substr(0, base.find("#"))
	var kept: PackedStringArray = []
	var placed := false
	for pair in query.split("&", false):
		if pair.get_slice("=", 0) == "ticket":
			if not placed and not ticket.is_empty():
				kept.append("ticket=" + ticket.uri_encode())
			placed = true
		else:
			kept.append(pair)
	if not placed and not ticket.is_empty():
		kept.append("ticket=" + ticket.uri_encode())
	if kept.is_empty():
		return base + frag
	return base + "?" + "&".join(kept) + frag


## T-24e: the member a ticket names (its payload, unchecked: the client asks
## the party page for a fresh ticket for the same member), or "".
static func ticket_member(ticket: String) -> String:
	if not ticket.begins_with(TICKET_PREFIX):
		return ""
	var parts := ticket.substr(TICKET_PREFIX.length()).split(".")
	if parts.size() != 2 or not is_base64url(parts[0]):
		return ""
	var json := JSON.new()
	if json.parse(base64url_decode(parts[0]).get_string_from_utf8()) != OK or typeof(json.data) != TYPE_DICTIONARY:
		return ""
	var m = json.data.get("m")
	return String(m) if typeof(m) == TYPE_STRING and is_member_id(String(m)) else ""


## T-24e: true when url is exactly ws(s)://<host>/play/<party>[?...] on the
## given host (wss:// when the page is https). Ports and case must match;
## userinfo, backslashes and other paths are refused.
static func is_play_url_on(url: String, host: String, secure: bool) -> bool:
	var scheme := "wss://" if secure else "ws://"
	if not url.begins_with(scheme) or host.is_empty():
		return false
	var rest := url.substr(scheme.length())
	var slash := rest.find("/")
	if slash < 0 or rest.substr(0, slash) != host:
		return false
	var path := rest.substr(slash).get_slice("?", 0).get_slice("#", 0)
	if path.find("\\") >= 0 or not path.begins_with("/play/"):
		return false
	return not play_party(url).is_empty()


## T-24e: the party id of a /play URL (ws[s]://host/play/<party>[?...]), or "".
static func play_party(url: String) -> String:
	var path := url.get_slice("?", 0).get_slice("#", 0)
	var at := path.find("/play/")
	if at < 0:
		return ""
	var rest := path.substr(at + 6).trim_suffix("/")
	if rest.is_empty() or rest.find("/") >= 0:
		return ""
	return rest.uri_decode()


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


## What a client sends the server right after connecting: its world ticket
## when it has one, else the party token. Never a member id (T-24d).
static func auth_payload(token: String, ticket: String = "") -> PackedByteArray:
	var data := {"v": PROTOCOL}
	if not ticket.is_empty():
		data["ticket"] = ticket
	else:
		data["token"] = token
	return JSON.stringify(data).to_utf8_buffer()


## Server side, token only (T-18): AUTH_OK when the auth payload is
## acceptable, else a short reason. Same as check_join(...).reason with no key.
static func check_auth(expected: String, payload: PackedByteArray) -> String:
	return String(check_join(expected, payload).reason)


## Server side: checks an auth payload. Returns {"ok": bool, "reason": String,
## "member": String}. Fails closed: anything unexpected is a refusal.
## - With a ticket key (the party server's game host always passes one): the
##   payload must carry a world ticket signed with that key, not expired, for
##   `party`; "member" is the ticket's member id, the only identity the server
##   uses. Any other field (a token, a member id) is ignored.
## - Without a key: the party token check of T-18 ("" expected = open server,
##   local play and tests only); "member" is "" (Net names the player).
## now: epoch seconds (tests pass a fixed time).
static func check_join(expected: String, payload: PackedByteArray, key: PackedByteArray = PackedByteArray(),
		party: String = "", now: int = -1) -> Dictionary:
	if payload.size() > MAX_AUTH_BYTES:
		return _auth_fail("auth too large")
	var json := JSON.new()
	if json.parse(payload.get_string_from_utf8()) != OK:  # no engine error log
		return _auth_fail("auth not JSON")
	var data = json.data
	if typeof(data) != TYPE_DICTIONARY:
		return _auth_fail("auth not JSON")
	var v = data.get("v")
	if not (typeof(v) == TYPE_INT or typeof(v) == TYPE_FLOAT) or v != PROTOCOL:
		return _auth_fail("protocol mismatch")
	if not key.is_empty():
		var ticket = data.get("ticket")
		if typeof(ticket) != TYPE_STRING or String(ticket).is_empty():
			return _auth_fail("no ticket")
		var t := verify_ticket(key, ticket, party, now)
		if not t.ok:
			return _auth_fail(t.reason)
		return {"ok": true, "reason": AUTH_OK, "member": t.member}
	var token = data.get("token")
	if typeof(token) != TYPE_STRING:
		return _auth_fail("bad token")
	if not expected.is_empty() and not tokens_equal(expected, token):
		return _auth_fail("bad token")
	return {"ok": true, "reason": AUTH_OK, "member": ""}


static func _auth_fail(reason: String) -> Dictionary:
	return {"ok": false, "reason": reason, "member": ""}


## Verifies a T-32a world ticket with the party server's key: the exact
## signature spelling, then kind "world", expiry and party. Returns {"ok",
## "reason" (malformed, bad-signature, not-a-world-ticket, expired,
## wrong-party, bad-member, no-party), "member", "expires"}. The payload is
## decoded only after its signature checks out.
static func verify_ticket(key: PackedByteArray, ticket: String, party: String, now: int = -1) -> Dictionary:
	var fail := func(reason: String) -> Dictionary:
		return {"ok": false, "reason": reason, "member": "", "expires": 0}
	if key.size() < 16:
		return fail.call("no key")
	if party.is_empty():
		return fail.call("no-party")  # a server with a key but no --party takes nobody
	if not ticket.begins_with(TICKET_PREFIX) or ticket.to_utf8_buffer().size() > TICKET_MAX_BYTES:
		return fail.call("malformed")
	var parts := ticket.substr(TICKET_PREFIX.length()).split(".")
	if parts.size() != 2 or parts[0].is_empty() or parts[1].is_empty():
		return fail.call("malformed")
	if not is_base64url(parts[0]) or not is_base64url(parts[1]):
		return fail.call("malformed")
	if not tokens_equal(ticket_mac(key, parts[0]), parts[1]):
		return fail.call("bad-signature")
	var json := JSON.new()
	if json.parse(base64url_decode(parts[0]).get_string_from_utf8()) != OK or typeof(json.data) != TYPE_DICTIONARY:
		return fail.call("malformed")
	var body: Dictionary = json.data
	var p = body.get("p")
	var m = body.get("m")
	var e = body.get("e")
	if typeof(p) != TYPE_STRING or typeof(m) != TYPE_STRING or not (typeof(e) == TYPE_INT or typeof(e) == TYPE_FLOAT):
		return fail.call("malformed")
	if body.get("u") != TICKET_USE:
		return fail.call("not-a-world-ticket")
	var t := now if now >= 0 else int(Time.get_unix_time_from_system())
	if float(e) <= float(t):
		return fail.call("expired")
	if not tokens_equal(String(p), party):
		return fail.call("wrong-party")
	if not is_member_id(String(m)):
		return fail.call("bad-member")
	return {"ok": true, "reason": AUTH_OK, "member": String(m), "expires": int(e)}


## base64url (no padding) of HMAC-SHA256(key, "ticket" + NUL + payload), as
## server/auth/src/ticket.ts signs world tickets.
static func ticket_mac(key: PackedByteArray, payload: String) -> String:
	var ctx := HMACContext.new()
	ctx.start(HashingContext.HASH_SHA256, key)
	ctx.update("ticket".to_utf8_buffer())
	ctx.update(PackedByteArray([0]))
	ctx.update(payload.to_utf8_buffer())
	return base64url_encode(ctx.finish())


static func base64url_encode(raw: PackedByteArray) -> String:
	return Marshalls.raw_to_base64(raw).replace("+", "-").replace("/", "_").replace("=", "")


## Decodes base64url (padding optional). Check is_base64url first: Godot logs
## an error for bad input.
static func base64url_decode(text: String) -> PackedByteArray:
	var s := text.replace("-", "+").replace("_", "/")
	while s.length() % 4 != 0:
		s += "="
	return Marshalls.base64_to_raw(s)


static func is_base64url(text: String) -> bool:
	if text.is_empty() or text.length() % 4 == 1:
		return false
	for i in text.length():
		var c := text.unicode_at(i)
		var ok := (c >= 48 and c <= 57) or (c >= 65 and c <= 90) or (c >= 97 and c <= 122) or c == 45 or c == 95
		if not ok:
			return false
	return true


## The verifying key from the game host's env var (base64url), or empty.
static func ticket_key_from_env(value: String) -> PackedByteArray:
	var v := value.strip_edges()
	if not is_base64url(v):
		return PackedByteArray()
	var key := base64url_decode(v)
	return key if key.size() >= 16 else PackedByteArray()


## A member id the server can key saves by: 1 to 64 letters, digits and
## _ - . : (starting with a letter or digit). "~" is the kits' own (extra
## connections) and "/" or spaces could reach a path: neither is allowed.
static func is_member_id(id: String) -> bool:
	if id.is_empty() or id.length() > MAX_MEMBER_ID:
		return false
	for i in id.length():
		var c := id.unicode_at(i)
		var alnum := (c >= 48 and c <= 57) or (c >= 65 and c <= 90) or (c >= 97 and c <= 122)
		if not alnum and (i == 0 or not char(c) in ["_", "-", ".", ":"]):
			return false
	return true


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


## The lowest spawn slot not in `used` (0, 1, 2, ...), so a player who joins
## after someone left takes the free place instead of stacking on another.
static func free_slot(used: Array) -> int:
	var slot := 0
	while used.has(slot):
		slot += 1
	return slot


# --- T-20d: reconnect after a lost world -------------------------------------
# Exponential backoff with "equal jitter" (AWS Architecture Blog, "Exponential
# Backoff and Jitter"): the step doubles from RECONNECT_FIRST_S up to
# RECONNECT_CAP_S; each wait is half the step plus a random part of the other
# half, so a world that comes back is not hit by every friend in the same
# frame, and no wait is ever near zero.

## The first step (and every step after a restart the world announced).
const RECONNECT_FIRST_S := 0.5
## The longest wait between two tries.
const RECONNECT_CAP_S := 8.0
## How long a client keeps trying before it shows "the world is down".
const RECONNECT_LIMIT_S := 60.0


## The backoff step for try number `attempt` (0 = the first): 0.5, 1, 2, 4, 8, 8...
static func reconnect_step(attempt: int) -> float:
	return minf(RECONNECT_CAP_S, RECONNECT_FIRST_S * pow(2.0, clampi(attempt, 0, 16)))


## After a restart the world announced, this many tries stay on the first
## step (about 2 to 4 s: a healthy restart is back by then), then the normal
## doubling starts, so a restart that never comes back does not hammer the
## ticket route and the /play limits.
const ANNOUNCED_FAST_TRIES := 8


## The wait before try `attempt`: half the step plus `random01` (0..1) of the
## other half. `announced`: the world said it restarts (Reload's _restarting),
## so the first ANNOUNCED_FAST_TRIES stay on the first step.
static func reconnect_delay(attempt: int, random01: float, announced := false) -> float:
	var step := reconnect_step(attempt)
	if announced:
		step = RECONNECT_FIRST_S if attempt < ANNOUNCED_FAST_TRIES else reconnect_step(attempt - ANNOUNCED_FAST_TRIES)
	return step / 2.0 + step / 2.0 * clampf(random01, 0.0, 1.0)


## The time limit: --reconnect-limit=S (tests only), else RECONNECT_LIMIT_S.
static func reconnect_limit(extra: Dictionary) -> float:
	var v := String(extra.get("reconnect-limit", ""))
	return clampf(float(v), 1.0, 600.0) if v.is_valid_float() else RECONNECT_LIMIT_S


## A connection the server ended with a goodbye (a kick, a replacement, the
## world closing on purpose) is never reconnected; one that just went away
## (no goodbye: a crash, a restart, a dead network) is.
static func reconnects_after_bye(reason: String) -> bool:
	return reason.is_empty()
