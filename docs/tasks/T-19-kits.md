# T-19: multiplayer genre kits

- Wave: M3 wave 2 (with T-22, T-24) · Depends on: T-18 · Milestone: M3
- Allowed protected paths: .github/workflows/ci.yml

## Goal

At least 3 kits friends can start from that are already shared worlds:
everyone spawns in, moves, and sees each other, ready for live edits.

## Files

- `games/_kits/<kit>/` (new): one folder per kit, copied from a vendored
  Summer template with its licence and attribution, plus a `kit/` folder with
  the multiplayer layer and a `KIT.md`
- `games/_shared/kit/` (new): kit helpers shared by every kit (boot, touch
  controls, name tags, CI driver), copied into kits by
  `scripts/game/sync_kit.py`
- `scripts/ci/kit_check.py`, `Makefile` target `kits-test`,
  `tests/games/` (copies, settings, kit list)
- `.github/workflows/ci.yml`: the `games` job also lists `games/_kits/*`
- `server/flow/src/kits.ts` (the kit list T-06 and T-14 read)

## Do

1. Pick 3 working templates from `vendor/summer/TEMPLATES.md` covering
   different genres. Copy each into `games/_kits/<kit>/`.
2. Make each one multiplayer through the `Net` autoload: one player per
   connection; synced player transforms and key state; server-authoritative
   enemies and pickups; per-player HUD names. Changes documented in `KIT.md`.
3. Live-edit ready: gameplay in swappable scenes and scripts, not autoloads;
   a stable `bp_id` meta on every node a player might point at; world state
   through `get_state()` and `set_state()` on a `WorldState` node.
4. Stretch mode and phone touch controls (on-screen stick and buttons).
5. Update the kit list T-06 and T-14 read so the flow recommends these kits.
6. Tests per kit: GUT unit tests, a 1-server 2-client convergence test,
   screenshots. Every kit in the CI game matrix.

## Acceptance checks (each becomes a test or CI step, written first)

- `ci` green for 3 kits, each with a 2-client convergence test
  (`scripts/ci/kit_check.py`, in `make kits-test`) and a
  `get_state`/`set_state` round-trip GUT test.
- `tests/games/`: kit copies of the shared helpers match, every kit has
  `KIT.md`, a licence, the Net autoload and a `WorldState`; the flow's kit
  list names the multiplayer kits.
- `docs/PROGRESS.md` updated; T-19 done.

## Out of scope

Hot reload mechanics (T-20), new art (template art or T-25 placeholders),
call-out UI (T-21), persistence storage (T-24).
