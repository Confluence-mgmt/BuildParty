# T-40: backups + restore drill

Repo: Confluence-mgmt/BuildParty ONLY. Set BP_TASK=T-40. Allowed protected paths: none.
Wave 1. Runs in parallel with T-34, T-39, T-42.

Files you own: server/backup/ (new), docs/ops/backup.md, and the backup lines in deploy/fly.toml.

## Do

1. Backups:
   - SQLite: an online-backup snapshot every N minutes, plus one on shutdown;
   - game repos: a git bundle per changed game;
   - world saves and screenshots: copied as they are.
   Each backup has a manifest with hashes. All of it goes to the ObjectStore (local by default, R2 when keys exist).
2. Retention: hourly backups for 48 hours, daily for 30 days, weekly for 12 weeks. Prune the rest.
3. Restore command `backup restore --at <time>` into an empty data dir, verifying the hashes. It refuses to overwrite a live data dir without --force.
4. Restore drill in `ci`:
   - create parties, games and saves;
   - back up;
   - wipe the data dir;
   - restore;
   - assert everything is back, and that a game still builds.
5. docs/ops/backup.md: what is backed up, where, and how to restore, in 10 lines or less for Mike.

## Done when

- `ci` is green with the restore drill.
- PROGRESS.md marks T-40 done.
