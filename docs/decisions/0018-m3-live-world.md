# 0018: M3 live world netcode and game-server hosting

Status: accepted for M3. Revisit after M3 playtests or when moving to Steam builds.

## Netcode for games: Godot's built-in multiplayer over WebSocket

- A server-authoritative headless Godot 4.6.3 process per party ("game server"). Clients are the same game's web or desktop export, using WebSocketMultiplayerPeer plus MultiplayerSpawner and MultiplayerSynchronizer.
- Why not the Colyseus Godot GDExtension for games (Genex's route): GDExtensions in web exports need dlink-enabled export templates and add a native build per platform. That's the main risk for phones. Built-in WebSocket works on web and desktop with stock templates.
- Colyseus stays for the party room (M2). Games talk only to their game server.
- Reversible: all game netcode sits behind a small autoload `Net` (connect, spawn, sync, rpc helpers) in games/_shared/net/, so swapping in Colyseus or ENet later touches one module.

## Hot reload: resource-pack patches plus a state snapshot

- After a change passes the gates, the server builds a .pck patch of changed scenes and scripts. The game server snapshots world state, loads the patch (ProjectSettings.load_resource_pack), re-instantiates the changed scenes, and restores state. Clients get a "reload" RPC with the patch URL and do the same.
- Fallback when a patch can't apply live (autoload, project settings or engine-level change): a fast full restart with the snapshot. Clients reconnect automatically, target under 15 s.

## Hosting game servers: process-per-party inside the app container first

- The app server (M2 image) spawns and supervises one game server process per active party, with a port pool, an idle timeout and resource caps. That gives zero new vendors and zero cost until something is deployed.
- Behind a `GameHost` interface with two adapters: `local` (default) and `edgegap` (deploys the game-server image, active only when EDGEGAP_TOKEN exists, else skipped). Edgegap stays the scale-out target from the spec.

## Assets: an asset router behind one interface

- 2D first: image generation for style frames, sprites and UI, behind `AssetProvider`. Providers are enabled only when their key exists (OPENAI_API_KEY, FAL_KEY). With no key, a deterministic placeholder provider is used (palette-correct shapes from the style bible), so nothing blocks.
- 3D, animation and audio providers (Meshy or Tripo, Uthana, ElevenLabs) are later adapters with the same interface.
- License rule: only providers and models whose terms allow commercial use. Log the provider and model per asset in an asset manifest.

## How T-18 built the netcode part (accepted)

- `Net` autoload in `games/_shared/net/` (`net.gd` plus pure helpers in
  `net_util.gd`). Godot cannot load files from outside a project, so each
  game carries a copy in `addons/bp_net/`, made by
  `scripts/game/sync_net.py`; `tests/games/test_net_copies.py` fails when a
  copy drifts. Kits (T-19) run the sync script, never edit the copy.
- Auth: the party token travels in the client's first message (Godot's
  `SceneMultiplayer` auth step), not in the WebSocket URL: Godot's
  WebSocket server cannot read the handshake URL. `Net.join(url)` still
  accepts `?token=` in the URL and strips it before connecting. The server
  compares tokens in constant time, checks a protocol number and a player
  cap (6, the party cap), and drops anyone else. An empty server token means
  an open server, for local play and tests only.
- `Net.join` replaces the brief's `connect(url, token)`: `Object.connect`
  is Godot's signal method and cannot be overridden.
- Server authority: synced properties belong to peer 1 (the server);
  clients send input with `Net.send_to_server`, handlers check
  `Net.sender_owns(node)`. Offline mode (`Net.start_offline`) makes the
  process peer 1, so the same code runs solo (preview site, tests).
- Not yet (guesses to revisit): no client-side interpolation or prediction
  (fine on LAN and nearby servers, laggy far away); no TLS (`wss://` needs a
  proxy or certificate in front of the game server: T-22); no reconnect.
