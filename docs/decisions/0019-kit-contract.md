# 0019: Multiplayer game kits and their contract

Status: accepted for M3 (T-19). Revisit when T-20 hot reload or T-21
call-outs need more from a kit.

## Decision

- Three Summer templates in different genres become shared-world kits in
  `games/_kits/`: platformer (2d-brario-platformer), arena
  (2d-vampire-survivor-roguelike) and open-world (3d-procedural-road-world).
  Picked because they work on pinned Godot 4.6.3, cover 2D side view, 2D top
  down and 3D, and map to the party genres people pitch most.
- Copies, not vendor edits: the template stays as it was; BuildParty code
  lives in each kit's `kit/` folder and extends the template's scripts or
  inherits its scenes. Attribution and licence in `KIT.md` and `LICENSE`.
- Server authority through `Net` (decision 0018): owners send input, the
  server simulates, clients show synced properties. Static level things are
  built identically on every peer with stable names; dynamic things
  (enemies, gems) use MultiplayerSpawner.
- World state is a plain Dictionary keyed by `bp_id` and player display name,
  with `kit` and `version`. This is what T-20 snapshots before a reload and
  T-24 saves for persistent worlds.
- The flow (server/flow/src/kits.ts) recommends a kit's `mp-` slug first
  inside a party for platformer, metroidvania, survivor and action3d, and
  then plays online from the first build (playerCount up to 6). Genres
  without a good fit (puzzle, tower defense, racing, shooter, sandbox,
  adventure) keep their solo template and park online play for later.
  The genre mapping is a guess to revisit after playtests.

## Consequences

- A new kit needs: KIT.md, WorldState, `kit/ci.json`, a round-trip GUT test,
  and a row in the flow's KITS list; `tests/games/test_kits.py` enforces it.
- The CI matrix finds kits by folder; `scripts/ci/game-dir.sh` maps a name to
  `games/<name>` or `games/_kits/<name>`.
