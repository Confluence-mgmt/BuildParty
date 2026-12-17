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
- **Areas** keep paths relative to the folders the server itself uses
  (database folder, `WORLDS_DIR`, `GAMES_DIR`, its parent for call-outs and
  playtests, `PLAY_DIR`, the data dir for local build objects), so a
  restore lands where the server reads.
- **Retention:** newest per hour for 48 hours, per UTC day for 30 days, per
  Monday-to-Sunday week for 12 weeks; the newest backup and anything newer
  than now are always kept. Blobs no kept manifest lists are deleted, except
  while another backup is in progress (a pending marker under an hour old).
- **Restore is verify-then-write:** every blob is downloaded and hashed into
  a staging folder first; a mismatch stops it with nothing written. A data
  dir with data is refused; `--force` moves each folder's contents to a
  `.pre-restore-<time>/` inside it (same filesystem). The manifest is not
  trusted: paths are checked, and no write or delete goes through a
  symlinked folder that leads out of its root.
- **Restore on boot** (`BACKUP_RESTORE_AT=<time|latest>`) is the Fly
  procedure: Fly volumes are only reachable from the running machine, and a
  restore under a running server would lose its writes. `main.ts` restores
  before it opens anything, as the app's user; `.restored-at` stops a repeat
  on later restarts; a failed restore stops the boot. `latest` is refused
  there, because setting the secret restarts the machine and its shutdown
  backup of the current data would be the latest. A backup whose SQLite
  snapshot fails `quick_check` is not taken.
- **Manifest paths under games** are limited to the bundle, `<id>.git/buildparty.json`
  and workspace files outside `.git`, so a tampered store cannot plant git config.
- **Disk floor:** a local backup is skipped under `BACKUP_MIN_FREE_MB`
  (default 200) free, so backups never fill the volume the database writes to.
- **Schedule in the party server** (`server/app/src/main.ts`): every
  `BACKUP_EVERY_MINUTES` (default 15) and on SIGINT/SIGTERM. The whole stop
  (waiting for a running backup, then the shutdown backup, not pruned) is
  capped at 25 s; Fly's `kill_timeout` is 30 s.
- **No npm dependency:** the image only installs `server/app`'s packages, so
  the code imports only `node:` modules and repo files, and the CLI takes
  `tsx` from `server/app` (a test guards both).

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
