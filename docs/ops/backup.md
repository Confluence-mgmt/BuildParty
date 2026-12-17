# Backups (T-40)

1. **What:** the party database and world index (SQLite online snapshots), every game repo (a git bundle when it changed, plus uncommitted work), world saves and thumbnails, call-out shots, playtest notes, served builds. Not kept: `builds/`, `live/`, `live-patches/` (rebuilt or transient).
2. **When:** every 15 minutes while the server runs (`BACKUP_EVERY_MINUTES`, 0 = off) and once on shutdown. Kept: hourly for 48 hours, daily for 30 days, weekly for 12 weeks.
3. **Where:** `BACKUP_DIR` (default `/data/backups`, the same disk as the data) until the R2 keys exist; then the R2 bucket under `backups/`, which survives losing the disk.
4. **Check:** `cd /app/server/app && node ../backup/bin/backup.mjs list`.
5. **Restore:** stop the app, then `node ../backup/bin/backup.mjs restore --at latest` (or `--at 2026-12-17T15:00:00Z`).
6. Restore checks every file's SHA-256 first; if anything is damaged, nothing is written.
7. It refuses a data dir that has data. `--force` moves the current data to `/data/.pre-restore-<time>/` (never deleted) and restores.
8. Start the app again. The `ci` restore drill (`make backup-test`) does this whole loop on every PR.
