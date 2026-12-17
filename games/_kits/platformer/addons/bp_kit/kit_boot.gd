extends RefCounted
## Starts a kit world in the right mode, the same way on every kit:
##   server:  godot --headless --path <kit> -- --server --port=9080 --token=T
##   client:  godot --path <kit> -- --url=ws://127.0.0.1:9080 --token=T --name=Ana --member=m1
##   web:     index.html?server=ws://127.0.0.1:9080&token=T&name=Ana&member=m1
##   alone:   no flags (offline: you are the authority, peer 1)
## Returns a short status line for the HUD. A world re-instanced while the
## connection is up (a hot reload, T-20) keeps it: only Net.mode() "none" starts.

const KitUtil := preload("kit_util.gd")
## Where a client keeps its device id (no --member / ?member=).
const DEVICE_FILE := "user://bp_device_id.txt"


static func start() -> String:
	match Net.mode():
		"server":
			return "server on port %d" % Net.cli.port
		"client":
			return "connected" if Net.is_online_client() else "joining"
		"offline":
			return "playing alone"
	var url: String = Net.cli.url
	var token: String = Net.cli.token
	if OS.has_feature("web"):
		url = page_param("server")
		token = page_param("token")
	if Net.wants_server():
		Net.start_server(Net.cli.port, token, Net.cli.max_players)
		return "server on port %d" % Net.cli.port
	if not url.is_empty():
		Net.join(url, token)
		return "joining " + url.get_slice("?", 0)
	Net.start_offline()
	return "playing alone (add ?server=ws://host:port&token=... to join friends)"


## The name this player asked for: --name=Ana, or ?name=Ana on the web.
static func wanted_name() -> String:
	if OS.has_feature("web"):
		return page_param("name")
	return String(Net.cli.extra.get("name", ""))


## The stable id this player's saved state is kept under (T-24b): the party
## member id from --member=m1 or ?member=m1 (the party's "Join world" link
## adds it), else a random device id kept in user:// so the same browser or
## machine comes back as the same player. "" when neither is usable.
static func member_id() -> String:
	var wanted := page_param("member") if OS.has_feature("web") else String(Net.cli.extra.get("member", ""))
	if KitUtil.is_member_id(wanted) and not wanted.contains("~"):
		return wanted
	return device_id()


static func device_id() -> String:
	var saved := FileAccess.get_file_as_string(DEVICE_FILE).strip_edges() if FileAccess.file_exists(DEVICE_FILE) else ""
	if KitUtil.is_member_id(saved):
		return saved
	var id := "dev-" + Crypto.new().generate_random_bytes(8).hex_encode()
	var f := FileAccess.open(DEVICE_FILE, FileAccess.WRITE)
	if f == null:
		return id  # no writable user:// (rare): still unique for this run
	f.store_string(id)
	f.close()
	return id


## True when on-screen touch controls should show: a touch screen, or
## --touch / ?touch=1 (CI screenshots and desktop testing).
static func wants_touch() -> bool:
	if Net.cli.extra.has("touch"):
		return true
	if OS.has_feature("web") and page_param("touch") == "1":
		return true
	return DisplayServer.is_touchscreen_available()


static func page_param(key: String) -> String:
	if not OS.has_feature("web"):
		return ""
	var v = JavaScriptBridge.eval("new URLSearchParams(window.location.search).get('%s') || ''" % key.uri_encode())
	return String(v) if v != null else ""
