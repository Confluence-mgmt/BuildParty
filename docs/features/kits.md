# Kits

## What it does

Three multiplayer genre kits that party games start from: platformer, arena
and open world. Each has one hero per connection, server-authoritative
enemies and pickups, name tags, phone stick and buttons, saves and call-out
targets.

## How it works

- `games/_kits/{platformer,arena,open-world}/`, each with a `KIT.md` for
  agents and its attribution.
- Shared modules copied into each kit by `scripts/game/sync_*.py`:
  `games/_shared/net` ([live world](live-world.md)), `kit`, `persist`,
  `reload`, `callout`, `demo`.
- The flow and Director recommend `mp-platformer`, `mp-arena`,
  `mp-open-world` for a party (up to 6 players).
- Decision: [0019](../decisions/0019-kit-contract.md).

## How to test it

- `make kits-test`; `scripts/ci/kit_check.py` (server, 2 rendered clients and
  a late joiner converge), run by `scripts/ci/check.sh games/_kits/<kit>`.

## Limits

- Placeholder art only (no image key, asset libraries not aggregated yet:
  T-52).

## Borrowed from

Summer Engine templates (MIT): 2d-brario-platformer,
2d-vampire-survivor-roguelike, 3d-procedural-road-world.
