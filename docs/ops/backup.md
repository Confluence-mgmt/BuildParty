# Backups (T-40)

1. **What:** party database and world index (SQLite online snapshots), every game repo (git bundle when changed, plus uncommitted work), world saves, thumbnails, call-out shots, playtest notes, served builds. Not kept: `builds/`, `live/`, `live-patches/` (rebuilt or transient).
2. **When:** every 15 min (`BACKUP_EVERY_MINUTES`, 0 = off) and on shutdown. Kept: hourly 48 h, daily 30 days, weekly 12 weeks.
3. **Where:** `/data/backups` on the data volume until the R2 keys exist (then the R2 bucket, `backups/`, which survives losing the volume). A local backup is skipped when the volume has under 200 MB free (`BACKUP_MIN_FREE_MB`); unchanged files are stored once, but a busy database adds a full copy per backup, so grow the 1 GB volume if `fly logs` shows "skipped".
4. **Check:** `fly ssh console -C "sh -c 'cd /app/server/app && node ../backup/bin/backup.mjs list'"`.
5. **Restore on Fly:** run step 4, pick the backup from before the problem, then `fly secrets set BACKUP_RESTORE_AT=<that id or time>`. The machine restarts and restores before the server opens any data, as the app's own user. `latest` is refused: the restart's own shutdown backup (the bad data) would be the latest.
6. Every file's SHA-256 is checked first; if anything is damaged, or there is not enough free space, nothing is written and the app does not start (`fly logs` says why).
7. The data that was there moves to `/data/.pre-restore-<time>/` (never deleted). Then `fly secrets unset BACKUP_RESTORE_AT`.
8. Elsewhere (compose, a laptop): stop the app, `node ../backup/bin/backup.mjs restore --at latest` as the app's user (as root: `chown -R node:node /data` after). `make backup-test` runs the whole loop in `ci` on every PR.
