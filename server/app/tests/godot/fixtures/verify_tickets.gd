extends SceneTree
## T-24d parity check: run inside a game with the Net addon
## (godot --headless --path games/mp-smoke -s <this file> -- --key=K --party=P --tickets=a,b,...)
## and print one JSON line: each ticket's NetUtil.verify_ticket result.

func _init() -> void:
	var NetUtil = load("res://addons/bp_net/net_util.gd")
	var args := {}
	for a in OS.get_cmdline_user_args():
		var eq := a.find("=")
		if a.begins_with("--") and eq > 0:
			args[a.substr(2, eq - 2)] = a.substr(eq + 1)
	var key: PackedByteArray = NetUtil.ticket_key_from_env(String(args.get("key", "")))
	var out := []
	for t in String(args.get("tickets", "")).split(",", false):
		out.append(NetUtil.verify_ticket(key, t, String(args.get("party", ""))))
	print("PARITY " + JSON.stringify(out))
	quit(0)
