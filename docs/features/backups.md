# Backups

## What it does

The party server backs itself up every 15 minutes and on shutdown, keeps
hourly, daily and weekly copies, and can restore everything with one command
or at boot.

## How it works

- `server/backup/src/` (no npm dependencies): `backup.ts` (online SQLite
  backup, git bundles of changed games, world saves, shots, notes, builds),
  `manifest.ts` (SHA-256 per file), `retention.ts` and `prune.ts` (48 h
  hourly, 30 d daily, 12 w weekly), `restore.ts` (verifies every hash and
  `integrity_check` first, refuses live data without `--force`), `cli.ts`
  (`backup run|list|prune|restore`), `boot.ts` (`BACKUP_RESTORE_AT`).
- Local `BACKUP_DIR` now; R2 when its keys exist (off).
- Ops notes: [backup](../ops/backup.md). Decision:
  [0040](../decisions/0040-backups.md).

## How to test it

- `make backup-test` (unit tests, then a restore drill on a real server).

## Limits

- Backups sit on the same volume until R2 keys exist.

## Borrowed from

Node's `node:sqlite` backup API and git bundles.
