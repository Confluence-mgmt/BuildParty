# T-24b: persistent worlds on the multiplayer kits

- Wave: M3 2b, after T-19, T-22 and T-24 · Depends on: T-19, T-22, T-24 · Milestone: M3
- Runs alongside T-20 and T-21: touches the kit folders, the shared kit and
  persist helpers (additive), their tests, and the world tests.
- Allowed protected paths: none.

## Goal

The three T-19 starters save and restore their worlds like mp-smoke does, so
any group that picks one can continue tomorrow.

## Required fixes (from the PR 32 spot-check, first)

- Players are keyed by display name (`kit/world_state.gd` in every kit), so
  two "Sam"s collide and one drops out of the save. Key them by a stable
  member id, keep the name only as a display field, and migrate old
  name-keyed saves (best effort, matched by name). Test: two players both
  named "Sam" both persist and restore.
- The late-joiner check in `scripts/ci/kit_check.py` is timing-only. Assert
  that the change (the coin) happened before the late client joined, and
  that the late client sees it.

## Do

1. For each kit: `python3 scripts/game/sync_persist.py games/_kits/<kit>`,
   register `Persist` after `Net`, put the WorldState in the group
   `bp_world_state`. `get_state()`/`set_state()` cover player positions,
   health, inventory or score; enemies and pickups already gone or collected;
   world changes; the current level. No transient effects (particles,
   velocity, timers under 1 s).
2. A schema version per kit (`STATE_VERSION`) and a `migrate_state` stub.
3. Autosave, save on last leave and load on start through the T-24
   WorldStore path (the same `WorldSession` args the T-22 game host uses).
4. KIT.md: what persists and how to add new state, in 5 lines.

## Acceptance checks

- Per kit, GUT: round trip after a scripted session (players move, collect,
  change the world); two "Sam"s; an older schema version migrates.
- Per kit, real Godot (`server/worlds/tests/godot/kits.test.ts`, in
  `make worlds-test`): kill -9 mid-session, restart, 2 clients reconnect and
  see the same world, losing at most one autosave interval; stop and
  restart round trip; a state 1 save migrates on load.
- `kit_check.py` late-joiner assertions.
- `ci` green; PROGRESS.md updated.

## Out of scope

New kit features, save UI, cloud backup, a server-vouched member id (see
decision 0024b).
