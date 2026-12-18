# Net: multiplayer for BuildParty games

One autoload, `Net`, is the only place a game touches networking (decision
`docs/decisions/0018-m3-live-world.md`). Today it uses Godot's built-in
WebSocket multiplayer, which runs in web exports (phones too) with stock
templates. Swapping in ENet or Colyseus later changes only this folder.

The model: one headless Godot **server** per party is the authority. It owns
every synced property. **Clients** (web or desktop exports of the same game)
send requests; the server checks them and changes the world; changes sync
back to everyone. **Offline** play makes the process its own server (peer
1), so the same code runs solo.

Working example: `games/mp-smoke/` (squares that move, a shared counter).

## Add it to a game

```sh
python3 scripts/game/sync_net.py games/<name>   # copies *.gd to addons/bp_net/
```

Then in `project.godot`:

```ini
[autoload]

Net="*res://addons/bp_net/net.gd"
```

Never edit `addons/bp_net/`: change `games/_shared/net/` and run
`sync_net.py --all`. `tests/games/test_net_copies.py` fails on a drifted copy.

## Run

```sh
# server (headless, the authority)
godot --headless --path games/<name> -- --server --port=9080 --token=PARTY_TOKEN
# desktop client
godot --path games/<name> -- --url=ws://127.0.0.1:9080 --token=PARTY_TOKEN
# web client: your main scene reads the page URL, e.g. mp-smoke's
#   index.html?server=ws://127.0.0.1:9080&token=PARTY_TOKEN
```

Flags (after `--`): `--server`, `--port=N` (default 9080), `--url=ws://...`,
`--token=T`, `--max-players=N` (default 6), `--party=ID`. Anything else lands
in `Net.cli.extra`. A `dedicated_server` export also counts as `--server`.

### Who a player is (T-24d)

A party's world is started by the game host with `--party=<id>` and the env
var `BP_WORLD_KEY` (T-26c: the party server's RSA public key, base64url of
its PEM; it verifies only, so game code cannot mint tickets; never an
argument, never in an export; Net reads it once and removes it from the
environment). A world ticket claiming more than two minutes plus 60 s is
refused as `too-long` (host-only `BP_WORLD_TICKET_MAX_S` raises that for
tests). Such a server takes **signed world tickets only** (T-32a's
`bpt1.` format, kind `world`): the client's `/play` URL carries
`?ticket=...`, `Net.join` sends it in the auth message, and the server checks
signature, kind, expiry and party before anyone spawns (`no ticket`,
`bad-signature`, `not-a-world-ticket`, `expired`, `too-long`, `wrong-party` in the log).
The player's member id comes from the ticket: `Net.member_of(peer_id)`. A
client never says who it is; key saves and per-player state by
`member_of`, never by an RPC argument or a display name. One connection per
member: a second join drops the older peer first (a reconnect), so the
member's state carries over. Without a key (local play, tests) the token
check applies and players are `peer-<id>`; offline you are `local`.

## API

| Call | Does |
|---|---|
| `Net.cli` | Parsed flags: `server`, `port`, `url`, `token`, `max_players`, `bind`, `party`, `extra` |
| `Net.wants_server()` | True with `--server` or a dedicated-server export |
| `Net.start_server(port, token, max_players)` | Listen; clients must send `token` ("" = open, local only) |
| `Net.join(url, token)` | Connect; `token` may also be `?token=` in the URL (stripped before connecting); a `?ticket=` is sent in the auth message too |
| `Net.member_of(peer_id)` | Who a player is (server and offline): the verified ticket's member id, `peer-<id>` without a key, `local` offline, `""` unknown |
| `Net.peer_of(member)` | The peer playing as `member` now, or 0 |
| `Net.start_offline()` | Play alone: you are peer 1 and the authority |
| `Net.leave()` | Disconnect or stop the server |
| `Net.mode()` | `"none"`, `"server"`, `"client"`, `"offline"` |
| `Net.is_server()` | True on the authority (server or offline) |
| `Net.is_online_client()` | True on a client the server accepted |
| `Net.my_id()` | This peer's id (1 on the authority) |
| `Net.players()` | Player ids (authority only) |
| `Net.spawn_players(scene, parent, setup)` | Adds a `MultiplayerSpawner`; the authority spawns one `scene` per player, named after its peer id, and frees it on leave. `setup(node, peer_id, index)` runs before it enters the tree |
| `Net.sync(node, props, on_change)` | Adds a `MultiplayerSynchronizer` "Sync" owned by the server for `props` (`"position"`, `"Child:prop"`) |
| `Net.send_to_server(node, method, args)` | Run `node.method(args)` on the authority (a direct call there, `rpc_id(1, ...)` from a client) |
| `Net.sender()` | Who sent the RPC being handled (0 = local call) |
| `Net.sender_owns(node)` | True when the sender owns `node` (its name is their peer id) or the call is local on the authority |
| `Net.status()` | T-20d: `{phase, text, tries, reason}`; phase `none`, `connecting`, `connected`, `reconnecting`, `down` (gave up), `left` (the server said goodbye) |
| `Net.is_reconnecting()` | T-20d: a lost world is being reconnected |
| `Net.kick(peer_id, reason)` | T-20d, server: drop a player on purpose (a goodbye first: the client does not reconnect) |
| `Net.expect_restart()` | T-20d, client: the world announced a restart; retry at the first step when it goes |
| `Net.reconnect(why, down_text)` | T-20d, client: drop this connection and reconnect as if lost (same episode) |
| `Net.rejoin()` | T-20d, client: start over after "the world is down" (the banner's Rejoin button) |
| `Net.auto_reconnect`, `Net.show_banner` | T-20d: reconnect a lost world (default on); show Net's small banner (default on) |

Signals: `player_joined(peer_id)` and `player_left(peer_id)` on the
authority; `connected(my_id)`, `connection_failed(reason)` and
`disconnected` on clients.

### Reconnect (T-20d)

A client that loses the world (the connection closes with no goodbye, or 5
heartbeats in a row go unanswered) reconnects on its own: backoff with
jitter (0.5, 1, 2, 4, then 8 s at most) for 60 s, a fresh world ticket before
every try, at once when the party page posts `bp-world-back`. Signals
`reconnecting(attempt, wait_s)` and `reconnected(my_id)`; giving up fires
`connection_failed("world down")` (`failure_text`: "The world is down.
Rejoin from the party"). `disconnected` fires only when the connection is
gone for good: the server said goodbye (`kick`, a second connection for the
same member, a server `leave()`) or `auto_reconnect` is off. Nodes the old
world spawned on this client are freed before a try. Tests only:
`--reconnect-limit=S`; `--reconnect` makes the first join keep trying (Reload
passes it to a client it restarts on a new build). Details:
`docs/features/hot-reload.md` "Reconnect".

`net_util.gd` holds the pure parts (flag parsing, token handling, auth
payload, world ticket check, replication configs, player colors), tested by
`games/mp-smoke/tests/test_net_util.gd` and `test_tickets.gd`.

## Patterns

Call `Net.spawn_players` and `Net.sync` in `_ready` on **every** side, so
the spawner and synchronizers exist at the same paths everywhere.

A player that moves by input (from `games/mp-smoke/player.gd`):

```gdscript
func _ready() -> void:
    Net.sync(self, ["position", "color"])

func _physics_process(delta: float) -> void:
    if String(name).to_int() == Net.my_id():
        var dir := Input.get_vector(&"move_left", &"move_right", &"move_up", &"move_down")
        if dir != _sent:
            _sent = dir
            Net.send_to_server(self, &"set_input", [dir])
    if Net.is_server():
        position += _input * SPEED * delta

@rpc("any_peer", "call_remote", "reliable")
func set_input(dir: Vector2) -> void:
    if Net.is_server() and Net.sender_owns(self) and dir.is_finite():
        _input = dir.limit_length(1.0)
```

Shared objects (doors, counters, chests) live in the main scene, call
`Net.sync(self, [...], true)` and take requests the same way; the server
decides.

Rules for kit authors:

- Only the server changes synced properties; clients ask.
- Every `any_peer` RPC checks `Net.is_server()` and, when it acts for a
  player, `Net.sender_owns(...)`. Clamp what clients send, and drop
  non-finite floats and vectors (`is_finite()`): one NaN syncs to everyone.
- Clients can only call the server: the server turns off Godot's
  `server_relay`, so a client cannot RPC another client through it.
- Keep test or debug drivers out of the web export (`exclude_filter`).
- Don't remove and re-add a world that holds spawned players: Godot's
  replication logs "An error happened during last spawn". `Net.leave()`
  first, or free the world and instance a new one.

## Tests

- `godot-test (<game>)`: GUT tests in the game.
- `make mp-test`: `scripts/ci/mp_check.py` (headless server, 2 clients
  scripted to move and bump, a wrong token refused, every view agrees 1 s
  after the last change, a screenshot per client) and `tests/mp/web_check.mjs`
  (the Web export in 2 browsers, desktop and phone, both see 2 players).
  Outputs in `build/ci/mp-smoke/`.

## Limits (for now)

No client-side interpolation or prediction (fine on nearby servers, laggy
far away); `wss://` comes from the app's `/play/:partyId` proxy behind its TLS (T-22, decision 0022); no automatic
reconnect (the Reload addon's restart path reconnects, T-20, `games/_shared/reload/`); persistence T-24.
