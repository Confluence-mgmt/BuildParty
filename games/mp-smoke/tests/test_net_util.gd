extends GutTest
## T-18: the pure parts of the Net module (games/_shared/net/net_util.gd).

const U := preload("res://addons/bp_net/net_util.gd")


func test_parse_args_defaults() -> void:
	var c: Dictionary = U.parse_args(PackedStringArray())
	assert_false(c.server)
	assert_eq(c.port, U.DEFAULT_PORT)
	assert_eq(c.url, "")
	assert_eq(c.token, "")
	assert_eq(c.max_players, U.DEFAULT_MAX_PLAYERS)
	assert_eq(c.extra, {})
	assert_eq(c.party, "")


func test_parse_args_server_flags() -> void:
	var c: Dictionary = U.parse_args(PackedStringArray(["--server", "--port=9123", "--token=abc", "--max-players=3"]))
	assert_true(c.server)
	assert_eq(c.port, 9123)
	assert_eq(c.token, "abc")
	assert_eq(c.max_players, 3)


func test_parse_args_rejects_bad_port() -> void:
	assert_eq(U.parse_args(PackedStringArray(["--port=0"])).port, U.DEFAULT_PORT)
	assert_eq(U.parse_args(PackedStringArray(["--port=70000"])).port, U.DEFAULT_PORT)
	assert_eq(U.parse_args(PackedStringArray(["--port=abc"])).port, U.DEFAULT_PORT)


func test_parse_args_client_token_from_url() -> void:
	var c: Dictionary = U.parse_args(PackedStringArray(["--url=ws://h:1/?token=x%20y"]))
	assert_false(c.server)
	assert_eq(c.url, "ws://h:1/?token=x%20y")
	assert_eq(c.token, "x y")


func test_parse_args_explicit_token_wins_over_url() -> void:
	var c: Dictionary = U.parse_args(PackedStringArray(["--url=ws://h:1/?token=a", "--token=b"]))
	assert_eq(c.token, "b")


func test_parse_args_extra_flags() -> void:
	var c: Dictionary = U.parse_args(PackedStringArray(["--ci-out=/tmp/x", "--bot", "plain"]))
	assert_eq(c.extra, {"ci-out": "/tmp/x", "bot": ""})


func test_token_from_url() -> void:
	assert_eq(U.token_from_url("ws://h:1"), "")
	assert_eq(U.token_from_url("ws://h:1/?a=1&token=t0k&b=2"), "t0k")
	assert_eq(U.token_from_url("ws://h:1/?mytoken=x"), "")
	assert_eq(U.token_from_url("ws://h:1/?token=abc#frag"), "abc")
	assert_eq(U.token_from_url("ws://h:1/?token"), "")


func test_url_without_token() -> void:
	assert_eq(U.url_without_token("ws://h:1"), "ws://h:1")
	assert_eq(U.url_without_token("ws://h:1/?token=t"), "ws://h:1/")
	assert_eq(U.url_without_token("ws://h:1/?a=1&token=t&b=2"), "ws://h:1/?a=1&b=2")
	assert_eq(U.url_without_token("ws://h:1/?token=t#f"), "ws://h:1/#f")


func test_tokens_equal() -> void:
	assert_true(U.tokens_equal("abc", "abc"))
	assert_false(U.tokens_equal("abc", "abd"))
	assert_false(U.tokens_equal("abc", "ab"))
	assert_true(U.tokens_equal("", ""))


func test_check_auth_accepts_right_token() -> void:
	assert_eq(U.check_auth("secret", U.auth_payload("secret")), U.AUTH_OK)


func test_check_auth_refuses_wrong_or_missing_token() -> void:
	assert_eq(U.check_auth("secret", U.auth_payload("nope")), "bad token")
	assert_eq(U.check_auth("secret", U.auth_payload("")), "bad token")


func test_check_auth_open_server_accepts_any_token() -> void:
	assert_eq(U.check_auth("", U.auth_payload("anything")), U.AUTH_OK)


func test_check_auth_refuses_garbage() -> void:
	assert_eq(U.check_auth("s", "not json".to_utf8_buffer()), "auth not JSON")
	assert_eq(U.check_auth("s", "[1]".to_utf8_buffer()), "auth not JSON")
	assert_eq(U.check_auth("s", JSON.stringify({"v": 99, "token": "s"}).to_utf8_buffer()), "protocol mismatch")
	assert_eq(U.check_auth("s", JSON.stringify({"v": U.PROTOCOL, "token": 5}).to_utf8_buffer()), "bad token")
	var big := PackedByteArray()
	big.resize(5000)
	assert_eq(U.check_auth("", big), "auth too large")


func test_replication_config_paths_and_modes() -> void:
	var cfg: SceneReplicationConfig = U.replication_config(["position", "Label:text"])
	var props := cfg.get_properties()
	assert_eq(props, [NodePath(":position"), NodePath("Label:text")])
	for p in props:
		assert_true(cfg.property_get_spawn(p))
		assert_eq(cfg.property_get_replication_mode(p), SceneReplicationConfig.REPLICATION_MODE_ALWAYS)
	var changes: SceneReplicationConfig = U.replication_config(["value"], true)
	assert_eq(changes.property_get_replication_mode(NodePath(":value")), SceneReplicationConfig.REPLICATION_MODE_ON_CHANGE)


func test_color_for_peer_is_stable_and_distinct() -> void:
	assert_eq(U.color_for_peer(1234), U.color_for_peer(1234))
	assert_ne(U.color_for_peer(1234), U.color_for_peer(1235))


func test_owner_of() -> void:
	var n := Node.new()
	n.name = "42"
	assert_eq(U.owner_of(n), 42)
	n.name = "Counter"
	assert_eq(U.owner_of(n), 1)
	n.set_meta("peer_id", 7)
	assert_eq(U.owner_of(n), 7)
	n.free()


func _auth(data: Variant) -> PackedByteArray:
	return JSON.stringify(data).to_utf8_buffer()


func test_check_auth_fails_closed_on_odd_versions() -> void:
	# Regression (review of PR 24): {"v": null} crashed int() and let the peer in.
	for v in [null, [1], {"a": 1}, "1", true]:
		assert_ne(U.check_auth("s", _auth({"v": v, "token": "WRONG"})), U.AUTH_OK, "v=%s" % [v])
		assert_ne(U.check_auth("", _auth({"v": v, "token": "x"})), U.AUTH_OK, "open server, v=%s" % [v])


func test_check_auth_fails_closed_on_odd_tokens() -> void:
	for t in [null, 5, [], {}, true]:
		assert_eq(U.check_auth("s", _auth({"v": U.PROTOCOL, "token": t})), "bad token", "token=%s" % [t])
	assert_eq(U.check_auth("s", _auth({"v": U.PROTOCOL})), "bad token")


func test_check_auth_never_returns_empty() -> void:
	for payload in [PackedByteArray(), "".to_utf8_buffer(), "{".to_utf8_buffer(), _auth(null), _auth({})]:
		var r: String = U.check_auth("s", payload)
		assert_false(r.is_empty())
		assert_ne(r, U.AUTH_OK)


func test_parse_args_server_false_stays_client() -> void:
	assert_false(U.parse_args(PackedStringArray(["--server=false"])).server)
	assert_true(U.parse_args(PackedStringArray(["--server=true"])).server)


func test_parse_args_caps_max_players() -> void:
	assert_eq(U.parse_args(PackedStringArray(["--max-players=999999"])).max_players, U.MAX_PLAYERS_LIMIT)


func test_free_slot() -> void:
	assert_eq(U.free_slot([]), 0)
	assert_eq(U.free_slot([0, 1]), 2)
	assert_eq(U.free_slot([1, 2]), 0)
	assert_eq(U.free_slot([0, 2]), 1)


# T-32a: game servers listen on loopback unless told otherwise (--bind=).
func test_parse_args_bind_defaults_to_loopback() -> void:
	assert_eq(U.parse_args(PackedStringArray()).bind, "127.0.0.1")
	assert_eq(U.parse_args(PackedStringArray(["--bind="])).bind, "127.0.0.1")
	assert_eq(U.parse_args(PackedStringArray(["--bind=0.0.0.0"])).bind, "0.0.0.0")
	assert_eq(U.parse_args(PackedStringArray(["--bind=0.0.0.0"])).extra, {})


# T-24e: a fresh ticket replaces the link's before every join and retry.
func test_url_with_ticket() -> void:
	assert_eq(U.url_with_ticket("ws://h/play/p1?ticket=old&name=Ana", "bpt1.new"), "ws://h/play/p1?ticket=bpt1.new&name=Ana")
	assert_eq(U.url_with_ticket("ws://h/play/p1", "bpt1.a"), "ws://h/play/p1?ticket=bpt1.a")
	assert_eq(U.url_with_ticket("ws://h/play/p1?token=T", "bpt1.a"), "ws://h/play/p1?token=T&ticket=bpt1.a")
	assert_eq(U.url_with_ticket("ws://h/play/p1?ticket=a&ticket=b", "bpt1.c"), "ws://h/play/p1?ticket=bpt1.c")
	assert_eq(U.url_with_ticket("ws://h/play/p1?ticket=a&x=1", ""), "ws://h/play/p1?x=1")
	assert_eq(U.url_with_ticket("ws://h/play/p1?x=1#f", "bpt1.a"), "ws://h/play/p1?x=1&ticket=bpt1.a#f")
	# Characters a ticket never has are still encoded; the URL reads back the same ticket.
	assert_eq(U.ticket_from_url(U.url_with_ticket("ws://h/play/p1", "bpt1.a b&c")), "bpt1.a b&c")


func test_ticket_member_and_play_party() -> void:
	var payload := U.base64url_encode(JSON.stringify({"p": "p1", "m": "m-ana", "e": 1, "s": "", "u": "world"}).to_utf8_buffer())
	assert_eq(U.ticket_member("bpt1.%s.sig" % payload), "m-ana")
	assert_eq(U.ticket_member("bpt1.!!.sig"), "")
	assert_eq(U.ticket_member("nope"), "")
	assert_eq(U.ticket_member(""), "")
	assert_eq(U.play_party("wss://h/play/p_abc?ticket=x"), "p_abc")
	assert_eq(U.play_party("ws://127.0.0.1:2567/play/p1/"), "p1")
	assert_eq(U.play_party("ws://h:9080/"), "")
	assert_eq(U.play_party("ws://h/play/a/b"), "")


# T-24e (review): a fresh ticket is asked for only when the game joins this page's own /play.
func test_is_play_url_on() -> void:
	assert_true(U.is_play_url_on("wss://party.example/play/p1?ticket=x", "party.example", true))
	assert_true(U.is_play_url_on("ws://127.0.0.1:2567/play/p1", "127.0.0.1:2567", false))
	assert_false(U.is_play_url_on("wss://evil.example/play/p1", "party.example", true))
	assert_false(U.is_play_url_on("wss://party.example.evil.example/play/p1", "party.example", true))
	assert_false(U.is_play_url_on("wss://party.example@evil.example/play/p1", "party.example", true))
	assert_false(U.is_play_url_on("ws://party.example/play/p1", "party.example", true), "https page: wss only")
	assert_false(U.is_play_url_on("wss://party.example:444/play/p1", "party.example", true))
	assert_false(U.is_play_url_on("wss://party.example/other/p1", "party.example", true))
	assert_false(U.is_play_url_on("wss://party.example/play/", "party.example", true))
	assert_false(U.is_play_url_on("wss://party.example", "party.example", true))
