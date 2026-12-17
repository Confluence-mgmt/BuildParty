/**
 * Where the party server keeps its data (T-40), read the same way as
 * server/app/src/config.ts and main.ts do, so a backup and a restore see the
 * same folders as the running server.
 *
 *   <dataDir>/buildparty.sqlite      party database (DATABASE_PATH)
 *   <worldsDir>/worlds.db            world index (WORLDS_DIR, default <dataDir>/worlds)
 *   <worldsDir>/worlds/<id>/...      world saves and thumbnails
 *   <gamesDir>/<id>.git, <id>/       game repos and workspaces (GAMES_DIR, default <dataDir>/games)
 *   <dataDir>/{playtests,callouts,play,objects}/   notes, call-out shots, served builds, local build objects
 */
import { dirname, join, resolve } from "node:path";
import { objectStoreFromEnv, type ObjectStore } from "../../gamestore/src/objects.ts";

export interface DataPaths {
  dataDir: string;
  databasePath: string;
  worldsDir: string;
  gamesDir: string;
}

/** Folders under the data dir copied as they are (everything else there is rebuilt or transient). */
export const DATA_SUBDIRS = ["playtests", "callouts", "play", "objects"] as const;

export function defaultPaths(databasePath: string, over: { worldsDir?: string; gamesDir?: string } = {}): DataPaths {
  const db = resolve(databasePath);
  const dataDir = dirname(db);
  return {
    dataDir,
    databasePath: db,
    worldsDir: resolve(over.worldsDir || join(dataDir, "worlds")),
    gamesDir: resolve(over.gamesDir || join(dataDir, "games")),
  };
}

export function pathsFromEnv(env: NodeJS.ProcessEnv): DataPaths {
  const db = env.DATABASE_PATH || "./data/buildparty.sqlite";
  if (db === ":memory:") throw new Error("DATABASE_PATH is :memory:, nothing to back up");
  return defaultPaths(db, { worldsDir: env.WORLDS_DIR, gamesDir: env.GAMES_DIR });
}

/** Local backup folder: BACKUP_DIR, default <dataDir>/backups. Used when the R2 keys are not set. */
export function backupDirFromEnv(env: NodeJS.ProcessEnv, paths: DataPaths): string {
  return resolve(env.BACKUP_DIR || join(paths.dataDir, "backups"));
}

/** The ObjectStore backups go to: R2 when its keys exist (same keys as builds, T-28), else the local backup folder. */
export function backupStoreFromEnv(env: NodeJS.ProcessEnv, paths: DataPaths): ObjectStore {
  return objectStoreFromEnv(env, backupDirFromEnv(env, paths));
}
