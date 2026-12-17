/**
 * Restore on boot (T-40): how a restore runs on Fly, where the volume is only
 * reachable from the app's own machine and the server must not be running.
 *
 *   fly secrets set BACKUP_RESTORE_AT=2026-12-17T15:00:00Z   (a time or a backup id from `backup list`)
 *
 * "latest" is refused here: setting the secret restarts the machine, and the
 * shutdown backup of that restart (the current, possibly bad, data) would be
 * the latest one. A time picks the newest backup at or before it.
 *
 * restarts the machine; before the party server opens any data, this
 * restores that backup as the server's own user (`--force`: the data that was
 * there moves to `.pre-restore-<time>/`). `<dataDir>/.restored-at` records
 * the value, so later restarts with the same secret do not restore again;
 * `fly secrets unset BACKUP_RESTORE_AT` afterwards. A failed restore stops
 * the boot, so the server never starts on half-restored data.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { backupDirFromEnv, backupStoreFromEnv, type DataPaths } from "./paths.ts";
import { restore, type RestoreResult } from "./restore.ts";

export const MARKER = ".restored-at";

export async function restoreOnBoot(env: NodeJS.ProcessEnv, paths: DataPaths, log: (l: string) => void = (l) => console.log(l)): Promise<RestoreResult | undefined> {
  const at = (env.BACKUP_RESTORE_AT ?? "").trim();
  if (!at) return undefined;
  const marker = join(paths.dataDir, MARKER);
  if (existsSync(marker) && readFileSync(marker, "utf8").trim() === at) {
    log(`[backup] BACKUP_RESTORE_AT=${at} was already restored; unset it (fly secrets unset BACKUP_RESTORE_AT)`);
    return undefined;
  }
  if (at === "latest")
    throw new Error("BACKUP_RESTORE_AT=latest is refused: the restart's own shutdown backup would be the latest. Set a time from before the problem or a backup id from `backup list`");
  log(`[backup] BACKUP_RESTORE_AT=${at}: restoring before the server starts`);
  const r = await restore({ objects: backupStoreFromEnv(env, paths), paths, at, force: true, backupDir: backupDirFromEnv(env, paths), log });
  writeFileSync(marker, `${at}\n`);
  log(`[backup] restored ${r.manifest.id}${r.movedAside ? `; the data that was there is in ${r.movedAside}` : ""}`);
  return r;
}
