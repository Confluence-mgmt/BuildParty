# T-24: persistent worlds (save, sleep, continue tomorrow)

- Wave: M3 wave 2 (with T-19 and T-22) · Depends on: T-18 · Milestone: M3

## Goal

The group closes the game tonight, and tomorrow the world is exactly where
they left it, on the right version.

## Files

- `games/_shared/persist/` (helper, `Persist` autoload, README), copied into
  games by `scripts/game/sync_persist.py`
- `server/worlds/` (`WorldStore`, `WorldSession`, routes, tests, README)
- Small hooks: `games/mp-smoke/` (WorldState, Persist autoload, CI bumper),
  `server/app` (a `routes` option, mounted in `main.ts`), `app/web` (the
  "Continue a world" section), `deploy/build-app.sh`, `Makefile`
- `docs/decisions/0024-persistent-worlds.md`

## Do

1. `games/_shared/persist/`: a helper that serializes WorldState.get_state()
   (T-19 contract) to JSON with a schema version, and restores it with
   set_state(). Include a migration hook for when a change alters the state
   shape.
2. `server/worlds/`: `WorldStore` (SQLite through Drizzle; blobs on disk under
   the data volume). It handles autosave every N seconds while players are
   in, saves on the last player leaving and on server stop, and loads on
   start.
3. Version binding: each save records the game version (git tag or build id).
   A save from an older version loads with the migration hook, or falls back
   to the last compatible version with a notice.
4. "Continue a world" entry in the party flow: list the party's games with
   their last-played time and a thumbnail (the last screenshot), then start
   on the latest save.
5. Backups: keep the last 10 saves per world, and allow restoring any of them
   (host only).
6. Tests:
   - Round-trip save and load on mp-smoke and one kit.
   - A server killed mid-session restores within one autosave interval.
   - A version-mismatch migration.
   - Restore an old save.

## Acceptance checks

- `ci` green, with kill-and-restore and migration tests.
- PROGRESS.md updated; T-24 done.

## Out of scope

Gallery and remix (M4). Starting the game server itself (T-22's `GameHost`
calls `WorldSession`).
