# T-18: game netcode foundation (Net autoload + multiplayer smoke)

- Wave: M3 wave 1 (with T-25) · Depends on: T-13, T-14 · Milestone: M3
- Allowed protected paths: (none)

## Goal

A proven, reusable way for any kit to become a shared world: one headless
Godot server, many web and desktop clients, synced players.

## Files

- `games/_shared/net/` (the `Net` autoload, pure helpers, README for kit
  authors), copied into games by `scripts/game/sync_net.py`
- `games/mp-smoke/` (2D world: players move and see each other, a shared
  counter anyone can bump, phone stretch mode)
- `scripts/ci/mp_check.py`, `tests/mp/` (web check), `Makefile` target
  `mp-test` (in `make test`), `tests/games/test_net_copies.py`
- `docs/decisions/0018-m3-live-world.md`

## Do

1. Copy the M3 decision to `docs/decisions/0018-m3-live-world.md`.
2. `Net` autoload: `start_server(port)`, `join(url, token)` (the brief's
   `connect`; Object.connect is taken), player join and leave signals, a
   spawn helper (MultiplayerSpawner), a sync helper (MultiplayerSynchronizer
   property lists), server-authority helpers, party-token auth checked by the
   server, `--server` flag detection. GUT tests for the pure parts.
3. `games/mp-smoke/`: the minimal 2D world with phone stretch mode.
4. Multiplayer test: a headless server and 2 clients scripted to move and
   bump the counter; every client converges on the server's positions and
   counter within 1 s; a screenshot from each client.
5. Web check: export mp-smoke for web; Playwright opens 2 pages against a
   local server and both see 2 players.
6. Document the Net API in `games/_shared/net/README.md` for T-19.

## Acceptance checks (each becomes a test or CI step, written first)

- `ci` green with `make mp-test` in the `test` job:
  `scripts/ci/mp_check.py` (1 server, 2 clients, a wrong token refused) and
  `tests/mp/web_check.mjs` (2 browsers, desktop and phone).
- `games/mp-smoke/tests/test_net_util.gd` and `test_mp_world.gd` pass in
  `godot-test (mp-smoke)`; `tests/games/test_net_copies.py` passes.
- PROGRESS.md updated; T-18 done.

## Out of scope

Hot reload (T-20), process management (T-22), persistence (T-24).
