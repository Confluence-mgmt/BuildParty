# 0044: database migrations on boot, behind a lock, refusing on failure

Status: accepted (T-44, M5).

## Context

The party store is SQLite on one Fly volume (decision 0009). Until T-44 its
schema was `CREATE TABLE IF NOT EXISTS` plus ad hoc `ALTER TABLE` lines in
the `Store` constructor: no version, no way to refuse a bad change, and a
partial change could leave the file half-migrated. Going hosted needs
schema changes that are safe to deploy unattended.

## Choices

- **Numbered, append-only migrations** in `server/app/src/migrate.ts`
  (`MIGRATIONS`), recorded in `schema_migrations (id, name, applied_at)`.
  Never edit or renumber a shipped migration; add the next number.
- **Migration 1 is the baseline** (`ensureSchema` in `db.ts`, the old
  constructor code, idempotent), so every database from before T-44 is
  adopted without a special path. `Store` calls `ensureSchema` only on a
  database with no `schema_migrations` table (tests, tools, `:memory:`), so
  it can never undo a later migration.
- **The lock is SQLite's own**: the whole run is one `BEGIN EXCLUSIVE`
  transaction with `busy_timeout = MIGRATION_LOCK_TIMEOUT_MS` (15 s). A
  second process waits, then refuses (`locked`). No lock file to go stale.
- **All or nothing**: any failing migration rolls back every migration of
  the run; nothing is recorded.
- **Refuse to start** on a failed migration, a held lock, or a database
  newer than the code (`newer`, e.g. an image rollback after a migration):
  `startApp` throws `BootRefused`, `main.ts` prints `refusing to start: ...`
  and exits 1. The machine never passes `/health`, so Fly routes it no
  traffic and the deploy fails.
- **On boot, not Fly's `release_command`**: release machines do not mount
  the app's volume, so they cannot reach the SQLite file.
- Order at boot: requested restore (`BACKUP_RESTORE_AT`), migrations, then
  everything else. Restoring an older backup and booting an older image is
  the rollback path for a bad migration.

## Consequences

- A later task that changes the party store's schema adds a migration and a
  test in `server/app/tests/migrate.test.ts`.
- The world index (`server/worlds`) is a separate database and keeps its
  own schema code; it moves to migrations when it first needs a change.
