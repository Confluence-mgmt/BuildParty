# 0022: Game world hosting (one game server per party)

Status: accepted (T-22). Builds on 0018 (Godot WebSocket netcode).

## Decision

- `server/gamehost` puts one game server behind a `GameHost` interface
  (`start(partyId, gameSlug, version)` returns `{url, token}`, plus `stop`,
  `status`, `logs`, `onChange`). The party server only talks to a
  `GameManager`, which wraps one host and adds player counts and idle stop.
- **local** (default): one headless Godot `--server` child process per party
  inside the app container. Ports come from a pool (`BP_GAME_PORTS`,
  9100-9199), each world gets its own `user://` folder and a fresh party game
  token per start. A /proc watchdog kills a world over its memory cap (512 MB)
  or over its CPU cap (100% of one core averaged over 30 s); the kill counts
  as a crash. Crashes restart the world (same port and token) at most 3 times,
  then the status is `crashed` and the party gets a notice. A world with no
  players for 10 minutes stops. stdout and stderr become structured log lines
  (JSON on the app's stdout, last 500 per party for `GET /parties/:id/game/logs`).
- **edgegap**: one Edgegap deployment per party (`POST /v2/deployments`,
  status poll, `DELETE /v1/stop/:id`), the token passed as a hidden env var.
  On only when `EDGEGAP_TOKEN` exists; `BP_GAME_HOST=auto` (default) picks it
  then, otherwise local. Images come from `server/gamehost/bin/edgegap-push.sh`
  (skips without the token). Tested against a mocked API only.
- **Serving**: the app proxies the game WebSocket at `/play/:partyId` on its
  own origin and port. Phones need no extra port, and `wss://` comes free from
  the TLS in front of the app (Fly, a reverse proxy). This closes T-18's
  "no wss://" limit. The proxy pipes raw bytes; the game server checks the
  token (Net's auth step), so the proxy holds no game secrets.
- **Protocol**: server message `game` `{status, url, version, gameSlug,
  token, players, restarts, error?}` to party members (on join, on
  `join-world`, on every change); client message `join-world`. Any member can
  start the party's world; only the host can switch it to another game.
  `GET /parties/:id/game` shows the status without the token.
- **Image**: every game with the Net addon is imported and Web-exported at
  build time into `/app/worlds/<slug>/{project,web}`; `/worlds/<slug>/` serves
  the web build, and "Join world" opens it with `?server=...&token=...`.

## Guesses (change freely)

Idle stop 10 min, memory cap 512 MB, CPU cap 100% over 30 s, 3 restarts,
100 ports, Edgegap fallback location (US East), Edgegap 0.25 vCPU / 512 MB
per world, app-version field names (from the docs, not tried live).

## Why

Zero new vendors or cost until a party outgrows one machine; one origin is
what makes phones and `wss://` simple. The interface keeps the Edgegap switch
to one environment variable.

## Limits

- Player counts and idle stop come from the proxy, so on Edgegap a world only
  stops when the party server stops it or Edgegap's `max_duration` ends it.
- Running worlds stop with the app; their state survives in T-24's saves
  (stop = save and quit) and loads on the next Continue or Join world.
- The watchdog's CPU cap kills rather than throttles (no cgroups in the
  container); a busy world restarts instead of slowing down.
- The local world gets its token as `--token=` (T-18's Net flags), so other
  processes in the container can read it in `/proc/<pid>/cmdline`. Follow-up
  (touches `games/_shared/net`, outside T-22): let Net read `BP_GAME_TOKEN`
  from the environment, as the Edgegap image already does.
- Game servers run as the same user as the party server; the sandbox for
  untrusted game code is still the open security follow-up from 0004.
