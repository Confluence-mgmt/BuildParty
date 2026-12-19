extends GutTest
## T-24d / T-26c: the game server's world ticket check (NetUtil.verify_ticket
## and check_join). The fixtures were signed the way server/auth/src/ticket.ts
## signs world tickets (RSA PKCS#1 v1.5 over SHA-256 of "ticket" NUL payload,
## base64url) with a throwaway key whose private half was never kept; KEY_B64
## is its public key as the game host passes it. Tickets from that class
## itself are checked by server/app/tests/godot/ticket-parity.test.ts (and
## reach real worlds in make live-world-test and the T-26 world e2e).

const U := preload("res://addons/bp_net/net_util.gd")
const KEY_B64 := "LS0tLS1CRUdJTiBQVUJMSUMgS0VZLS0tLS0KTUlJQklqQU5CZ2txaGtpRzl3MEJBUUVGQUFPQ0FROEFNSUlCQ2dLQ0FRRUFyclBDc3NEamU2SDhFSVhaeFdQawpWWE95SXk3VWR3bmxIRVZ1b0Y0VE9sNmlhVnU4UURKSHI1VkZrYm1QN0J6NWIzdmR3YjR4L0RwQTRVMTJMaEpLCnZ1dThqTEdoMVJPSzBiSGc2bWJIVUQ0dVFtY2dKLzM4UkFHK2NNU0FVc2hoTnRBL0tnTjVITGpETForT3FxMkwKeGwzeUhmVU42TTZvMmFoVVI3S0drVTZEZXpxYllZcTdaSFlTSXdEMWdvTXVyRzg1VzRTeC93VEY5UWg0MDM3cgpWZjVXOWs4UmFqNlNOYzlCbHJ3TXF3TlBFMDVncmdacUVOaFZYWE0wOEh1Q3J0cC9YZWIwSGJ1Z25uMURMTGoyCmxLSWF5elgrUDhBaHF3RS9uSUhybGl6WHdZZGxGQytqcE1XUTNBK0dnRzJlSFNvY3BLcUlSbndlMDM4bGtmZm8KUVFJREFRQUIKLS0tLS1FTkQgUFVCTElDIEtFWS0tLS0tCg"
const E := 2000000000  # every fixture expires then
const NOW := E - 100  # within a world ticket's life (two minutes) of E
## {p: "p-one", m: "m-ana", e: E, s: "abc", u: "world"}
const GOOD := "bpt1.eyJwIjoicC1vbmUiLCJtIjoibS1hbmEiLCJlIjoyMDAwMDAwMDAwLCJzIjoiYWJjIiwidSI6IndvcmxkIn0.muR4Q_uSNj59zlKEVOTgh8eZYhoNloDTlZz54fCqmEnKsDSGBGTXbPoJuAmOXkkbJcknByG6lWBvTdtQBezGnI94WdNcfsQAIGK2PSW8hJV1hqKuR4ttnI-45dqw-TsoK1UCpJjKeQQn4if4hxqjPooh0C8y6vcih87dHKtDqs_BCmR_6W_s58A_m03U1bCYemhBxzm8VJWzjPVOQBGSmkaHWOACLCGzdX8Ks2npYL_3bTvPZO4wcygwk8rMBefU003-dIUrHGEF2V59LVbbUjJbxv2tNV0WavUVgqtHFa8oCJ4x_88PNQoyD7RBoFskFROWRYuBgzRXui2LtuVF_Q"
## Same, u: "build" (a play-link ticket: never a seat).
const BUILD := "bpt1.eyJwIjoicC1vbmUiLCJtIjoibS1hbmEiLCJlIjoyMDAwMDAwMDAwLCJzIjoiYWJjIiwidSI6ImJ1aWxkIn0.PwWLVS6SFEguM1oMtz92MYI-Y0FlsIebQxQoQcKk1TzV0L93GPbv8vHDbiTum4Ujfdr0w7G6Ctvktt7-1bF8nWySO0PuOJPJQRG1qI0U7DvxICa8MQjntNekdjsZZic_9C6lYyiL4RHj2QclQVXvBH9yaYD6kRi9wBe3cfJZyantiNVofVaJbzHqLt0zDzFPqYQDZ3Vj5fjRUVcBBH3x0ucuJkltPeCMVeRsJZVgYmMFmwoo8rNUZspAaZADTCcw462o_F72rKhH_20S4IGhx_F8FXX8vqOpmw5SKMNWDkgE2cHjkqmB-ZxIm_NLiHzXRQj4Vj_yokjKJ_cDXwF_WA"
## Same, no kind (from before kinds existed).
const NO_KIND := "bpt1.eyJwIjoicC1vbmUiLCJtIjoibS1hbmEiLCJlIjoyMDAwMDAwMDAwLCJzIjoiYWJjIn0.BsxrIjnHpsRx8hJW1_iJy5qyCD-KyWd5ePChzF5-9fx3-bCiyw9CsoH00epVKIBhliv2UYrz3KJQHhGkVH3l2uvey8-g0omPxlXWMNhhx_jvl0wgTQO6zkw58kqEIn2KQqCywWVjJ0inaIhAIF87WVw3jzailFG9VGeNmwckg_Cxm3DwEx4XlPsHNLqVVw6-zMhPA8-eKEjtaS5Mhx5GXlxV8TVF63uVFOLFx8RNz9BA8nqP9MHSm4Gy3kZEVlpmqNyYHr-6w3k86ivmmGv0KkIUbcxD7j-qvg89vp-xgeeveWid43JvKpUIpz9MUaljwSePme0wdN14Up65qrZQag"
## m: "m-ana~2" (the kits' own extra-connection ids are never a member).
const TILDE := "bpt1.eyJwIjoicC1vbmUiLCJtIjoibS1hbmF-MiIsImUiOjIwMDAwMDAwMDAsInMiOiIiLCJ1Ijoid29ybGQifQ.CMkx6THvnFh_kPyiYpEFi65Vaa_mhx6UITbob_r1vi90CKuHZ-YhbJ8ndFC2hcPUKuEE7J7fVgZHsKj6YlcMnzhxADgjdJWr35LQTgWfFpDtVOz_-wTIEAX5ATvQuQYGS3-XtFAjT9BgN4QCZVzjwrV7PJNQkBtl6jUlq78NITdim9mCNGU3U7F0Lu_LLR2Hn_PCrjZyUPkx2ufA6HFMe8nS1spzmkObNy4QWEEJKgCZqh8xY_KbMWYNoNiagfKMTJArHtYPPCe1-Zsanc1WPqjEsLGj1SmtYmquzGWgpYTfCdKYrkrbJq2tL47iGTcuRWYC2oD9ElX71bSfjMWQkQ"
## The GOOD payload (s: "") signed with another RSA key.
const OTHER_KEY := "bpt1.eyJwIjoicC1vbmUiLCJtIjoibS1hbmEiLCJlIjoyMDAwMDAwMDAwLCJzIjoiIiwidSI6IndvcmxkIn0.dzXPzgxqXmRt2yglELQWbU6jpvjZJ6kngsOVNxpdXUfGT17UiFg4PitJYp5Nm2x3T0QXykrfEroVdvKCLo-GdsSfWAAKt4nT6cmolBrjayeQTYMivmIdRkA5lV3HMZIke0eNFmnlizBGck_IEqd1LLTzcXVnNBzN_y5-7ZKlUBHVyB2VTjDZV-2LQVmOQhdAsVBGRcNiDgIQ0iYhw0l9ctT8qpD610Ely4L0pP7yVIfwJ2GSq60zFvwLkiN9YX1FKQ0fU-qjcUMVDjLKXe22Yk936mPH26EkSZLO9qkLsdDVP6ILlsNDhkr-jY-9N2hMhjwV-4y7nZg2S0D2KJJriw"
## Signed by the right key but e = E + 1 day: longer than any world ticket lives.
const LONG := "bpt1.eyJwIjoicC1vbmUiLCJtIjoibS1hbmEiLCJlIjoyMDAwMDg2NDAwLCJzIjoiYWJjIiwidSI6IndvcmxkIn0.Ii4P0ERN_5XCVrkWEedJpJ8vlpQjlXqpLzNuq9fCZYXzm4rg6Uiigj8FuCnrOgt6cxj5noGNrLB0J9X0KO9E_hVLQ_a3GG7Nxpl22Arlk0ypABzzzHIgh-9QnrEx-BsXWvjeJdf7eg69VQJKmfxlRtNwwvxEsBhcJMtOXBvJ4fUwOZ6gOIzYWaBsYB7LQ50TpWqY07ygboG5eCaQz-ni1mMhDuxdS9k2tTbtcspIcPvXR8k4SYcY-X7bl0KjNG7aUtm4hK4h-JG_qj9yMw5c9l0yklr_iieYl6Jm6wwf_kKrRrLQAMewnLs1vPi6adFGVO4Xi4m40TSSjC23lGWCRQ"
## T-26b style: HMAC-SHA256 with a shared key (what a world holding that key could mint).
const HMAC := "bpt1.eyJwIjoicC1vbmUiLCJtIjoibS1hbmEiLCJlIjoyMDAwMDAwMDAwLCJzIjoiIiwidSI6IndvcmxkIn0.V54s-HUYSR612q4wl05GahaZcahLsXOlHbTgVNo4DHw"

var key := PackedByteArray()


func before_each() -> void:
	key = U.ticket_key_from_env(KEY_B64)


func _verify(ticket: String, party := "p-one", now := NOW) -> Dictionary:
	return U.verify_ticket(key, ticket, party, now)


func test_key_from_env() -> void:
	assert_true(key.get_string_from_utf8().begins_with("-----BEGIN PUBLIC KEY-----"))
	assert_true(U.ticket_key_from_env("").is_empty())
	assert_true(U.ticket_key_from_env("short").is_empty(), "not a key")
	assert_true(U.ticket_key_from_env("not base64 url!").is_empty())
	assert_true(U.ticket_key_from_env(U.base64url_encode("0123456789abcdef0123456789abcdef".to_utf8_buffer())).is_empty(), "a shared (HMAC) key is no longer a key")


func test_a_private_key_is_never_taken() -> void:
	var k := Crypto.new().generate_rsa(1024)
	var pem := k.save_to_string(false)
	assert_true(pem.begins_with("-----BEGIN PRIVATE KEY-----") or pem.begins_with("-----BEGIN RSA PRIVATE KEY-----"), pem.left(40))
	assert_true(U.ticket_key_from_env(U.base64url_encode(pem.to_utf8_buffer())).is_empty(), "a world must never hold a signing key")
	assert_eq(U.verify_ticket(pem.to_utf8_buffer(), GOOD, "p-one", NOW).reason, "no key")


func test_a_good_ticket_names_its_member() -> void:
	var r := _verify(GOOD)
	assert_true(r.ok, r.reason)
	assert_eq(r.member, "m-ana")
	assert_eq(r.expires, E)


func test_forged_tickets_are_refused() -> void:
	assert_eq(_verify(OTHER_KEY).reason, "bad-signature")
	assert_eq(_verify(HMAC).reason, "bad-signature", "a T-26b world key cannot mint any more")
	# The payload changed (another member), the signature kept.
	var payload := U.base64url_encode(JSON.stringify({"p": "p-one", "m": "m-ben", "e": E, "s": "abc", "u": "world"}).to_utf8_buffer())
	var sig := GOOD.get_slice(".", 2)
	assert_eq(_verify("bpt1.%s.%s" % [payload, sig]).reason, "bad-signature")
	# Re-spelt signature (extra base64 characters decode to the same bytes in lax decoders).
	assert_eq(_verify(GOOD + "A").reason, "bad-signature")
	assert_eq(_verify(GOOD.substr(0, GOOD.length() - 1)).reason, "bad-signature")


func test_expired_ticket_is_refused() -> void:
	assert_eq(_verify(GOOD, "p-one", E).reason, "expired")
	assert_eq(_verify(GOOD, "p-one", E + 1).reason, "expired")
	assert_true(_verify(GOOD, "p-one", E - 1).ok)


func test_a_ticket_living_longer_than_a_world_ticket_is_refused() -> void:
	assert_eq(_verify(LONG).reason, "too-long", "properly signed, but no world ticket lives a day")
	assert_eq(_verify(GOOD, "p-one", E - 181).reason, "too-long", "three minutes ahead is more than two plus slack")
	assert_true(_verify(GOOD, "p-one", E - 180).ok)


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
