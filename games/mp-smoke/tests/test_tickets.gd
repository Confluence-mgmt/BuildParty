extends GutTest
## T-24d: the game server's world ticket check (NetUtil.verify_ticket and
## check_join). The fixtures were signed the way server/auth/src/ticket.ts
## signs (HMAC-SHA256 over "ticket" NUL payload, base64url). Tickets from
## that class itself are checked by server/app/tests/godot/ticket-parity.test.ts
## (and reach real worlds in make live-world-test and the T-26 world e2e).

const U := preload("res://addons/bp_net/net_util.gd")
const KEY_B64 := "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY"
const NOW := 1900000000  # the fixtures expire at 2000000000
## {p: "p-one", m: "m-ana", e: 2000000000, s: "abc", u: "world"}
const GOOD := "bpt1.eyJwIjoicC1vbmUiLCJtIjoibS1hbmEiLCJlIjoyMDAwMDAwMDAwLCJzIjoiYWJjIiwidSI6IndvcmxkIn0.noWS-dzB9j9KG3gl28BL9DYettY-XGWkGHnA78qejEU"
## Same, u: "build" (a play-link ticket: never a seat).
const BUILD := "bpt1.eyJwIjoicC1vbmUiLCJtIjoibS1hbmEiLCJlIjoyMDAwMDAwMDAwLCJzIjoiYWJjIiwidSI6ImJ1aWxkIn0.ITitXmJsNT5gVAjglHlnpS8xLCRxeKHvhxXmR2ykOtU"
## Same, no kind (from before kinds existed).
const NO_KIND := "bpt1.eyJwIjoicC1vbmUiLCJtIjoibS1hbmEiLCJlIjoyMDAwMDAwMDAwLCJzIjoiYWJjIn0.1d5clULfrTAPodsLJuKy24zKzHHU-V0Ci1JUUK7KXF4"
## m: "m-ana~2" (the kits' own extra-connection ids are never a member).
const TILDE := "bpt1.eyJwIjoicC1vbmUiLCJtIjoibS1hbmF-MiIsImUiOjIwMDAwMDAwMDAsInMiOiIiLCJ1Ijoid29ybGQifQ.OAGh4CGOahZTZqF1oKAYbvk6PofoEeEdK5k-UYMuAsw"
## The GOOD payload signed with another key.
const OTHER_KEY := "bpt1.eyJwIjoicC1vbmUiLCJtIjoibS1hbmEiLCJlIjoyMDAwMDAwMDAwLCJzIjoiIiwidSI6IndvcmxkIn0.PQYOUxaaxGF7P-BNFA7CAr0_-gwRixf-2f_OwOeq5aU"

var key := PackedByteArray()


func before_each() -> void:
	key = U.ticket_key_from_env(KEY_B64)


func _verify(ticket: String, party := "p-one", now := NOW) -> Dictionary:
	return U.verify_ticket(key, ticket, party, now)


func test_key_from_env() -> void:
	assert_eq(key.get_string_from_utf8(), "0123456789abcdef0123456789abcdef")
	assert_true(U.ticket_key_from_env("").is_empty())
	assert_true(U.ticket_key_from_env("short").is_empty(), "under 16 bytes is no key")
	assert_true(U.ticket_key_from_env("not base64 url!").is_empty())


func test_a_good_ticket_names_its_member() -> void:
	var r := _verify(GOOD)
	assert_true(r.ok, r.reason)
	assert_eq(r.member, "m-ana")
	assert_eq(r.expires, 2000000000)


func test_forged_tickets_are_refused() -> void:
	assert_eq(_verify(OTHER_KEY).reason, "bad-signature")
	# The payload changed (another member), the signature kept.
	var payload := U.base64url_encode(JSON.stringify({"p": "p-one", "m": "m-ben", "e": 2000000000, "s": "abc", "u": "world"}).to_utf8_buffer())
	var sig := GOOD.get_slice(".", 2)
	assert_eq(_verify("bpt1.%s.%s" % [payload, sig]).reason, "bad-signature")
	# Re-spelt signature (extra base64 characters decode to the same bytes in lax decoders).
	assert_eq(_verify(GOOD + "A").reason, "bad-signature")
	assert_eq(_verify(GOOD.substr(0, GOOD.length() - 1)).reason, "bad-signature")


func test_expired_ticket_is_refused() -> void:
	assert_eq(_verify(GOOD, "p-one", 2000000000).reason, "expired")
	assert_eq(_verify(GOOD, "p-one", 2000000001).reason, "expired")
	assert_true(_verify(GOOD, "p-one", 1999999999).ok)


func test_ticket_for_another_party_is_refused() -> void:
	assert_eq(_verify(GOOD, "p-two").reason, "wrong-party")
	assert_eq(_verify(GOOD, "").reason, "no-party", "a server with a key but no party takes nobody")


func test_only_world_tickets_open_a_seat() -> void:
	assert_eq(_verify(BUILD).reason, "not-a-world-ticket")
	assert_eq(_verify(NO_KIND).reason, "not-a-world-ticket")


func test_member_ids_the_kits_reserve_are_refused() -> void:
	assert_eq(_verify(TILDE).reason, "bad-member")


func test_malformed_tickets_fail_closed() -> void:
	for t in ["", "bpt1.", "bpt1.a", "bpt1..sig", "bpt1.a.b.c", "bpt2." + GOOD.substr(5), "bpt1.a b.c",
			"bpt1." + "A".repeat(2000) + ".x", GOOD.replace("bpt1.", "")]:
		var r := _verify(t)
		assert_false(r.ok, "ticket %s" % t.left(40))
		assert_eq(r.member, "")
	assert_false(U.verify_ticket(PackedByteArray(), GOOD, "p-one", NOW).ok, "no key, no seat")


func test_join_with_a_key_takes_tickets_only() -> void:
	var r := U.check_join("tok", U.auth_payload("", GOOD), key, "p-one", NOW)
	assert_true(r.ok, r.reason)
	assert_eq(r.member, "m-ana")
	# The party token alone does not open a ticketed world.
	r = U.check_join("tok", U.auth_payload("tok"), key, "p-one", NOW)
	assert_false(r.ok)
	assert_eq(r.reason, "no ticket")
	assert_eq(r.member, "")


func test_join_ignores_a_member_the_client_claims() -> void:
	var payload := JSON.stringify({"v": U.PROTOCOL, "ticket": GOOD, "member": "m-ben", "m": "m-ben", "member_id": "m-ben"}).to_utf8_buffer()
	var r := U.check_join("", payload, key, "p-one", NOW)
	assert_true(r.ok, r.reason)
	assert_eq(r.member, "m-ana", "the ticket says who; nothing else does")


func test_join_without_a_key_is_the_token_check_and_names_nobody() -> void:
	var r := U.check_join("tok", U.auth_payload("tok"))
	assert_true(r.ok)
	assert_eq(r.member, "", "Net names the player by peer")
	assert_eq(U.check_join("tok", U.auth_payload("nope")).reason, "bad token")


func test_auth_payload_sends_the_ticket_not_the_token() -> void:
	var data: Dictionary = JSON.parse_string(U.auth_payload("tok", GOOD).get_string_from_utf8())
	assert_eq(data.keys().size(), 2)
	assert_eq(data.ticket, GOOD)
	assert_false(data.has("token"))
	assert_false(data.has("member"))
	data = JSON.parse_string(U.auth_payload("tok").get_string_from_utf8())
	assert_eq(data.token, "tok")


func test_ticket_from_url() -> void:
	assert_eq(U.ticket_from_url("wss://h/play/p1?ticket=bpt1.a.b"), "bpt1.a.b")
	assert_eq(U.ticket_from_url("wss://h/play/p1?x=1&ticket=bpt1.a%2Eb&token=t"), "bpt1.a.b")
	assert_eq(U.ticket_from_url("wss://h/play/p1"), "")
	# The ticket stays in the handshake URL (the /play proxy needs it); only the token is taken out.
	assert_eq(U.url_without_token("wss://h/play/p1?ticket=T&token=S"), "wss://h/play/p1?ticket=T")


func test_parse_args_party() -> void:
	assert_eq(U.parse_args(PackedStringArray(["--server", "--party=p-one"])).party, "p-one")
	assert_eq(U.parse_args(PackedStringArray()).party, "")


func test_member_ids() -> void:
	for ok in ["m-ana", "m_ABC123", "peer-12", "local", "a.b:c"]:
		assert_true(U.is_member_id(ok), ok)
	for bad in ["", "-x", "m~2", "../x", "m/x", "m x", "x".repeat(65)]:
		assert_false(U.is_member_id(bad), bad)


func test_a_second_server_start_keeps_the_ticket_key() -> void:
	# Review round 2: start_server unsets the key from the env after reading it, so
	# a later start in the same process must keep it (never token-only joins).
	var net: Node = load("res://addons/bp_net/net.gd").new()
	add_child_autofree(net)
	net.cli["party"] = "p-one"
	OS.set_environment(U.TICKET_KEY_ENV, KEY_B64)
	assert_eq(net.start_server(19377, "tok", 4, "127.0.0.1"), OK)
	assert_false(OS.has_environment(U.TICKET_KEY_ENV), "the key leaves the env")
	net.leave()
	net.cli["party"] = ""
	assert_eq(net.start_server(19377, "tok", 4, "127.0.0.1"), OK)
	var join: Dictionary = U.check_join("tok", JSON.stringify({"v": U.PROTOCOL, "token": "tok"}).to_utf8_buffer(), net._ticket_key, net._party_id, NOW)
	assert_false(bool(join.ok), "a token alone still cannot join")
	assert_eq(net._party_id, "p-one")
	assert_true(bool(U.check_join("tok", JSON.stringify({"v": U.PROTOCOL, "ticket": GOOD}).to_utf8_buffer(), net._ticket_key, net._party_id, NOW).ok))
	net.leave()
