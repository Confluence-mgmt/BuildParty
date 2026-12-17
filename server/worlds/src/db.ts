/**
 * World storage tables (T-24): SQLite through Drizzle (decision 0009, same as
 * server/app). Save files themselves live on disk under the data volume; the
 * tables index them.
 *
 * - worlds: one per (party, game). Last played time, last load notice.
 * - saves: one row per kept save file (the last `keep` per world, default 10).
 */
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const worlds = sqliteTable(
  "worlds",
  {
    id: text("id").primaryKey(),
    partyId: text("party_id").notNull(),
    gameSlug: text("game_slug").notNull(),
    createdAt: integer("created_at").notNull(),
    lastPlayedAt: integer("last_played_at").notNull(),
    /** Next save sequence number (saves are ordered by seq, newest = highest). */
    nextSeq: integer("next_seq").notNull(),
    /** What the game said after its last load (fallback or migration), "" if nothing. */
    lastNotice: text("last_notice").notNull(),
    hasThumbnail: integer("has_thumbnail").notNull(),
    /**
     * Launch generation. A host restore bumps it: saves a game server of an
     * older generation still writes (its autosaves, its stop save) are dropped,
     * so they can't bury the restored save.
     */
    gen: integer("gen").notNull(),
  },
  (t) => [uniqueIndex("worlds_party_game").on(t.partyId, t.gameSlug)],
);

export const saves = sqliteTable("saves", {
  id: text("id").primaryKey(),
  worldId: text("world_id").notNull(),
  seq: integer("seq").notNull(),
  /** When the game wrote it (ms). */
  savedAt: integer("saved_at").notNull(),
  /** When the store took it in (ms). */
  storedAt: integer("stored_at").notNull(),
  gameVersion: text("game_version").notNull(),
  stateVersion: integer("state_version").notNull(),
  /** autosave | last-leave | stop | request | manual | restore */
  reason: text("reason").notNull(),
  /** For reason "restore": the save it copies. */
  restoredFrom: text("restored_from"),
  bytes: integer("bytes").notNull(),
  /** SHA-256 of the state alone: equal states are not stored twice in a row. */
  stateHash: text("state_hash").notNull(),
});

/** Kept in step with the tables above (a test round-trips both). */
const DDL = `
CREATE TABLE IF NOT EXISTS worlds (
  id TEXT PRIMARY KEY,
  party_id TEXT NOT NULL,
  game_slug TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_played_at INTEGER NOT NULL,
  next_seq INTEGER NOT NULL,
  last_notice TEXT NOT NULL,
  has_thumbnail INTEGER NOT NULL,
  gen INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS worlds_party_game ON worlds (party_id, game_slug);
CREATE TABLE IF NOT EXISTS saves (
  id TEXT PRIMARY KEY,
  world_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  saved_at INTEGER NOT NULL,
  stored_at INTEGER NOT NULL,
  game_version TEXT NOT NULL,
  state_version INTEGER NOT NULL,
  reason TEXT NOT NULL,
  restored_from TEXT,
  bytes INTEGER NOT NULL,
  state_hash TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS saves_world_seq ON saves (world_id, seq);
`;

export type Db = BetterSQLite3Database<Record<string, never>>;

export function openDb(path: string): { db: Db; sqlite: Database.Database } {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const sqlite = new Database(path);
  sqlite.pragma("journal_mode = WAL");
  sqlite.exec(DDL);
  return { db: drizzle(sqlite), sqlite };
}
