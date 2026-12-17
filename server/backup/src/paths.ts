/**
 * Where the party server keeps its data (T-40), worked out exactly as
 * server/app (config.ts, main.ts, callouts.ts, agents.ts, server.ts) does,
 * so a backup and a restore see the same folders as the running server.
 *
 *   <dataDir>/buildparty.sqlite        party database (DATABASE_PATH)
 *   <dataDir>/objects/                 local build objects (T-28, when R2 is off)
 *   <worldsDir>/worlds.db, worlds/...  world index, saves, thumbnails (WORLDS_DIR, default <dataDir>/worlds)
 *   <gamesDir>/<id>.git, <id>/         game repos and workspaces (GAMES_DIR, default <dataDir>/games)
 *   <gamesDir>/../{callouts,playtests} call-out shots and playtest notes (next to the games folder)
 *   <playDir>/<slug>/                  served builds (PLAY_DIR, default <dataDir>/play)
 */
import { dirname, join, resolve } from "node:path";
import { objectStoreFromEnv, type ObjectStore } from "../../gamestore/src/objects.ts";

export interface DataPaths {
  dataDir: string;
  databasePath: string;
  worldsDir: string;
  gamesDir: string;
  playDir: string;
}

/** Where each manifest area is rooted. */
export function areaRoots(p: DataPaths) {
  return {
    db: dirname(p.databasePath),
    worlds: p.worldsDir,
    games: p.gamesDir,
    data: p.dataDir,
    play: p.playDir,
    side: dirname(p.gamesDir),
  } as const;
}

/** Folders copied as they are, per area (everything else in the data dir is rebuilt or transient). */
export const COPIED: { area: "data" | "side"; dir: string }[] = [
  { area: "data", dir: "objects" },
  { area: "side", dir: "callouts" },
  { area: "side", dir: "playtests" },
];

export function defaultPaths(databasePath: string, over: { worldsDir?: string; gamesDir?: string; playDir?: string } = {}): DataPaths {
  const db = resolve(databasePath);
  const dataDir = dirname(db);
  return {
    dataDir,
    databasePath: db,
    worldsDir: resolve(over.worldsDir || join(dataDir, "worlds")),
    gamesDir: resolve(over.gamesDir || join(dataDir, "games")),
    playDir: resolve(over.playDir || join(dataDir, "play")),
  };
}

export function pathsFromEnv(env: NodeJS.ProcessEnv): DataPaths {
  const db = env.DATABASE_PATH || "./data/buildparty.sqlite";
  if (db === ":memory:") throw new Error("DATABASE_PATH is :memory:, nothing to back up");
  return defaultPaths(db, { worldsDir: env.WORLDS_DIR, gamesDir: env.GAMES_DIR, playDir: env.PLAY_DIR });
}

/** Local backup folder: BACKUP_DIR, default <dataDir>/backups. Used when the R2 keys are not set. */
export function backupDirFromEnv(env: NodeJS.ProcessEnv, paths: DataPaths): string {
  return resolve(env.BACKUP_DIR || join(paths.dataDir, "backups"));
}

/** The ObjectStore backups go to: R2 when its keys exist (same keys as builds, T-28), else the local backup folder. */
export function backupStoreFromEnv(env: NodeJS.ProcessEnv, paths: DataPaths): ObjectStore {
  return objectStoreFromEnv(env, backupDirFromEnv(env, paths));
}

/** Free space below which a local backup is skipped (BACKUP_MIN_FREE_MB, default 200), so backups never fill the data volume. */
export function minFreeBytesFromEnv(env: NodeJS.ProcessEnv): number {
  const raw = env.BACKUP_MIN_FREE_MB ?? "200";
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) throw new Error(`BACKUP_MIN_FREE_MB must be a number of MB, got ${raw}`);
  return n * 1024 * 1024;
}
