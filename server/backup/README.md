# server/backup (T-40)

Backups of a party server's data to the ObjectStore, retention, restore and
the restore drill. Decision: `docs/decisions/0040-backups.md`. For Mike:
`docs/ops/backup.md`.

- `src/backup.ts` one backup: SQLite online snapshots, a git bundle per
  changed game, files copied as they are; a manifest with SHA-256 per file.
- `src/prune.ts`, `src/retention.ts` hourly 48 h, daily 30 d, weekly 12 w.
- `src/restore.ts` verify every file, refuse live data unless `force`, write.
- `src/schedule.ts` the party server's timer and shutdown backup.
- `src/boot.ts` `BACKUP_RESTORE_AT=<time|latest>`: restore before the server starts (the Fly way).
- `src/cli.ts` `backup run|list|prune|restore --at <time|latest|id> [--data <dir>] [--force]`.

Environment: `DATABASE_PATH`, `WORLDS_DIR`, `GAMES_DIR` (as the server),
`BACKUP_DIR` (default `<data>/backups`), `BACKUP_EVERY_MINUTES` (default 15,
0 = off), `BACKUP_MIN_FREE_MB` (default 200), `BACKUP_RESTORE_AT`, the R2 keys (`R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`,
`R2_BUCKET`, `R2_ENDPOINT` or `R2_ACCOUNT_ID`) switch the target to R2.

Tests: `make backup-test` (unit tests, then `tests/drill/` on the real server
and Godot).
