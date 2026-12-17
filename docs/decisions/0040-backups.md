# 0040: backups and the restore drill

Status: accepted (T-40, orchestrator call, reversible).

## What we chose

- **Content-addressed blobs plus a manifest per backup** in the ObjectStore
  (T-28's `LocalObjectStore`, or `R2ObjectStore` when the R2 keys exist):
  `backups/blobs/<sha[0:2]>/<sha256>` and
  `backups/manifests/<time>.json` (format `buildparty-backup/1`, every entry
  with its area, path, kind, SHA-256 and size). An unchanged file is stored
  once however many backups list it, so served builds (the same Godot wasm
  in every version) cost almost nothing after the first backup.
- **SQLite through the online backup API** (`node:sqlite` `backup()`, Node
  22.16 or later), safe while the server writes; no extra dependency, so the
  image needs no new `npm ci`. Restore runs `PRAGMA integrity_check`.
- **Games as git bundles of every ref**, only when the refs or the game's
  `buildparty.json` changed since the last backup (else the last bundle is
  reused), plus uncommitted workspace files and deletions. Restore rebuilds
  the bare repo from the bundle and makes the worktree with `GameStore`.
- **Areas** keep paths relative to the database folder, `WORLDS_DIR`,
  `GAMES_DIR` and the data dir, so a restore lands where the server reads.
- **Retention:** newest per hour for 48 hours, per UTC day for 30 days, per
  Monday-to-Sunday week for 12 weeks; the newest backup and anything newer
  than now are always kept. Blobs no kept manifest lists are deleted, except
  while another backup is in progress (a pending marker under an hour old).
- **Restore is verify-then-write:** every blob is downloaded and hashed into
  a staging folder first; a mismatch stops it with nothing written. A data
  dir with data is refused; `--force` moves it to `.pre-restore-<time>/`.
- **Schedule in the party server** (`server/app/src/main.ts`): every
  `BACKUP_EVERY_MINUTES` (default 15) and on SIGINT/SIGTERM (25 s cap; Fly's
  `kill_timeout` is 30 s).

## Why

Mike runs one machine with SQLite on one volume (T-17). The volume is the
single point of failure; R2 off-site copies need only keys. The drill in
`ci` proves restore works on every PR instead of on the bad day.

## Limits

- Local backups share the data volume: they cover bad writes and deletes,
  not a lost volume. Off-site needs the R2 keys (Mike).
- Soft-deleted games (`.trash/`) and `.versions/` checkouts are not backed
  up; checkouts are rebuilt from tags.
- One backup writer at a time is assumed (the server, or the CLI with the
  server stopped); the pending marker only protects blob clean-up.
