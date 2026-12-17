/**
 * `backup` CLI (T-40). Reads the same environment as the party server
 * (DATABASE_PATH, WORLDS_DIR, GAMES_DIR; BACKUP_DIR or the R2 keys).
 *
 *   backup run                       take a backup now, then prune
 *   backup list                      every backup, oldest first
 *   backup prune                     apply retention
 *   backup restore --at <time|latest|id> [--data <dir>] [--force]
 *
 * Exit codes: 0 ok, 1 failed (nothing changed when a check failed), 2 usage.
 */
import { basename, join, resolve } from "node:path";
import { runBackup } from "./backup.ts";
import { listBackups, readManifest } from "./manifest.ts";
import { backupDirFromEnv, backupStoreFromEnv, defaultPaths, minFreeBytesFromEnv, pathsFromEnv } from "./paths.ts";
import { prune } from "./prune.ts";
import { restore } from "./restore.ts";
import { mb } from "./backup.ts";

export interface Io {
  env: NodeJS.ProcessEnv;
  log: (s: string) => void;
  err: (s: string) => void;
}

const USAGE = `usage:
  backup run
  backup list
  backup prune
  backup restore --at <time|latest|backup id> [--data <dir>] [--force]`;

export async function main(argv: string[], io: Io = { env: process.env, log: (s) => console.log(s), err: (s) => console.error(s) }): Promise<number> {
  const [cmd, ...rest] = argv;
  const flags: Record<string, string | true> = {};
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (!a.startsWith("--")) return usage(io, `unexpected ${a}`);
    const name = a.slice(2);
    if (name === "force") flags.force = true;
    else if (name === "at" || name === "data") {
      const v = rest[++i];
      if (v === undefined || v.startsWith("--")) return usage(io, `--${name} needs a value`);
      flags[name] = v;
    } else return usage(io, `unknown flag ${a}`);
  }
  try {
    const env = io.env;
    // The backups are found from the server's own settings; --data only moves where a restore writes.
    const serverPaths = pathsFromEnv(env);
    const objects = backupStoreFromEnv(env, serverPaths);
    const backupDir = backupDirFromEnv(env, serverPaths);
    // --data <dir>: every folder in the default layout under <dir> (WORLDS_DIR, GAMES_DIR and PLAY_DIR do not apply).
    const paths = typeof flags.data === "string" ? defaultPaths(join(resolve(flags.data), basename(serverPaths.databasePath))) : serverPaths;
    if (typeof flags.data === "string" && cmd !== "restore") return usage(io, "--data is only for restore");
    switch (cmd) {
      case "run": {
        await runBackup({ paths, objects, reason: "manual", log: io.log, minFreeBytes: minFreeBytesFromEnv(env) });
        await prune({ objects, log: io.log });
        return 0;
      }
      case "list": {
        const all = await listBackups(objects);
        if (!all.length) io.log(`no backups in ${objects.describe}`);
        for (const b of all) {
          const m = await readManifest(objects, b.id).catch((e: Error) => e);
          io.log(m instanceof Error ? `${b.id}  unreadable: ${m.message}` : `${b.id}  ${m.createdAt}  ${m.reason}  ${m.entries.length} files  ${mb(m.totals?.bytes ?? 0)}  ${m.games.length} games`);
        }
        return 0;
      }
      case "prune": {
        const r = await prune({ objects, log: io.log });
        io.log(`kept ${r.kept.length}, removed ${r.removed.length}, ${r.blobsDeleted} unused files deleted${r.blobsSkipped ? " (file clean-up skipped: a backup is in progress)" : ""}`);
        return 0;
      }
      case "restore": {
        if (typeof flags.at !== "string") return usage(io, "restore needs --at <time|latest|backup id>");
        const r = await restore({ objects, paths, at: flags.at, force: flags.force === true, backupDir, log: io.log });
        io.log(`restored ${r.manifest.id} into ${paths.dataDir}${r.movedAside ? `; the data that was there is in ${r.movedAside}` : ""}`);
        return 0;
      }
      default:
        return usage(io, cmd ? `unknown command ${cmd}` : "");
    }
  } catch (e) {
    io.err(`backup ${cmd}: ${(e as Error).message}`);
    return 1;
  }
}

function usage(io: Io, why: string): number {
  io.err(`${why ? `${why}\n` : ""}${USAGE}`);
  return 2;
}
