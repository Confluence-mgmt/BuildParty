# T-22: game server manager + hosting adapters

- Wave: M3 wave 2 (with T-19, T-24) · Depends on: T-18 · Milestone: M3
- Allowed protected paths: .github/workflows/, Dockerfile

## Goal

Every active party gets its own running game server automatically, inside
our one image for now, with a switch to Edgegap later.

## Files

- `server/gamehost/` (new): `GameHost` interface, `local` and `edgegap`
  adapters, port pool, `/play/:partyId` WebSocket proxy, `GameManager`
  (idle stop, player counts, status changes), tests, README,
  `bin/edgegap-push.sh`
- Small additive changes: `server/app/` (game routes, room wiring),
  `packages/protocol` (`game` server message, `join-world` client message),
  `app/web/` ("Join world" button)
- `Dockerfile`, `deploy/build-worlds.sh`, `deploy/worlds-check.sh` (compose
  test, run by `deploy/ci-image.sh`), `Makefile` target `gamehost-test`
- `docs/decisions/0022-game-hosting.md`

## Do

1. `GameHost`: `start(partyId, gameSlug, version)` returns `{url, token}`;
   `stop`; `status`; `logs`. Adapters:
   - `local`: spawns a headless Godot `--server` child process; port pool,
     CPU and memory caps, auto-restart on crash (at most 3 tries, then a
     Board notice), idle stop after N minutes with 0 players, structured logs.
   - `edgegap`: builds and pushes the game-server image and deploys per party
     through Edgegap's API; active only when `EDGEGAP_TOKEN` exists, otherwise
     skipped; tests use a mocked HTTP layer.
2. Serving: the app server proxies the game WebSocket at `/play/:partyId`, so
   one origin works on phones (and `wss://` comes free behind the app's TLS).
   Web clients get the server URL from the party's `game` message.
3. Protocol: `game` `{status: starting | running | stopped | crashed, url,
   version, ...}` plus a `join-world` client message. The web client shows a
   "Join world" button.
4. Dockerfile: the image holds the imported game projects and their Web
   exports (`/app/worlds/<slug>/`) plus the Godot binary path, and runs
   everything as non-root.

## Acceptance checks (each becomes a test or CI step, written first)

- `make gamehost-test` (in `make test`): start, connect, idle stop, crash and
  restart (3 tries then crashed), two parties side by side isolated, the
  proxy, the edgegap adapter against a mocked API, skip without a token.
- `server/app/tests/game.test.ts`: `join-world` starts the party's world and
  every member gets the `game` message; routes.
- CI `image` job: `deploy/worlds-check.sh` shows 2 parallel parties, each
  with its own Godot world reached through `/play/:partyId`, and a token of
  one party refused by the other's world.
- `ci` green; PROGRESS.md updated with "Needs from Mike (optional, for
  scale): EDGEGAP_TOKEN".

## Out of scope

Hot reload (T-20), persistence (T-24).
