extends GutTest
## T-94: Net's WebSocket peers have room for a busy world. With Godot's 64 KiB
## defaults, live party runs logged "Buffer payload full! Dropping data." on
## clients that fell behind, and dropped reliable messages left them unable to
## catch up on live patches.

const NetScript := preload("res://addons/bp_net/net.gd")


func test_peers_get_big_buffers() -> void:
	var peer: WebSocketMultiplayerPeer = NetScript._new_peer()
	assert_gte(peer.inbound_buffer_size, 1 << 21, "inbound buffer")
	assert_gte(peer.outbound_buffer_size, 1 << 21, "outbound buffer")
	assert_gte(peer.max_queued_packets, 16384, "queued packets")
