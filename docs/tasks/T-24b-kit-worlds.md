# T-24b: persistent worlds on the multiplayer kits

- Wave: M3, after T-19 and T-24 · Depends on: T-19, T-24 · Milestone: M3

## Goal

The kits friends start from come back after a restart exactly like
mp-smoke does (T-24 covered only mp-smoke, because T-19 had not merged).

## Do

1. For each kit in `games/_kits/`: `python3 scripts/game/sync_persist.py
   games/_kits/<kit>`, register `Persist` after `Net` in `project.godot`,
   and put the kit's WorldState node in the group `bp_world_state`
   (`games/_shared/persist/README.md`).
2. Add each kit to `server/worlds/tests/godot/worlds.test.ts`: round trip
   (stop, restart, same state) through `gameCopy("<kit path>")`, with real
   kit state (positions of pickups and enemies, not only a counter).
3. `tests/games/test_persist_copies.py` then covers the kits' copies.

## Acceptance checks

- `ci` green with a real-Godot round trip per kit.
- PROGRESS.md updated; T-24b done.
