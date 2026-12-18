extends RefCounted
## Starts a kit world in the right mode, the same way on every kit:
##   server:  godot --headless --path <kit> -- --server --port=9080 --token=T
##            (the game host adds --party=<id> and BP_WORLD_KEY: tickets only)
##   client:  godot --path <kit> -- --url=ws://127.0.0.1:9080/?ticket=bpt1... --name=Ana
##   web:     index.html?server=wss://host/play/<party>?ticket=bpt1...&name=Ana
## Who a player is comes from their signed world ticket, checked by the
## server (T-24d); there is no member flag. A keyless local server takes
## --token=T and names players by peer.
##   alone:   no flags (offline: you are the authority, peer 1)
## Returns a short status line for the HUD. A world re-instanced while the
## connection is up (a hot reload, T-20) keeps it: only Net.mode() "none" starts.

const KitUtil := preload("kit_util.gd")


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
	var v = JavaScriptBridge.eval("(function(k){var h=new URLSearchParams(location.hash.slice(1));return h.has(k)?h.get(k):(new URLSearchParams(location.search).get(k)||'')})('%s')" % key.uri_encode())
	return String(v) if v != null else ""
