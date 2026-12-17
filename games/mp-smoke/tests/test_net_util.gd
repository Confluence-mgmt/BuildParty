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
	assert_eq(U.check_auth("secret", U.auth_payload("secret")), "")


func test_check_auth_refuses_wrong_or_missing_token() -> void:
	assert_eq(U.check_auth("secret", U.auth_payload("nope")), "bad token")
	assert_eq(U.check_auth("secret", U.auth_payload("")), "bad token")


func test_check_auth_open_server_accepts_any_token() -> void:
	assert_eq(U.check_auth("", U.auth_payload("anything")), "")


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
