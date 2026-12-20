/**
 * Boot-time database migrations (T-44, decision 0044).
 *
 * - Numbered migrations 1, 2, 3... recorded in `schema_migrations`.
 * - The lock: one `BEGIN EXCLUSIVE` transaction around the whole run, so a
 *   second process (an overlapping deploy, a backup tool writing) waits up
 *   to `lockTimeoutMs` and then refuses, never migrating alongside.
 * - All or nothing: a failing migration rolls back every migration of the
 *   run and throws; boot then refuses to start (main.ts exits 1), so the
 *   new machine never passes /health, Fly routes it no traffic and the
 *   deploy fails with the data untouched (roll back: docs/deploy.md).
 * - A database newer than this code (a rollback to an older image) refuses
 *   too, instead of running old code on a new schema.
 *
 * Migrations must be safe to run on a database that already has the change
 * (migration 1 adopts databases made before migrations existed).
 */
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import Database from "better-sqlite3";
import { ensureSchema } from "./db.ts";

export interface Migration {
  id: number;
  name: string;
  up(db: Database.Database): void;
}

/** Every migration, in order. Append only: never edit or renumber a shipped one. */
export const MIGRATIONS: Migration[] = [
  { id: 1, name: "party store baseline (T-10 tables, T-32a device columns)", up: ensureSchema },
];

export class MigrationError extends Error {
  constructor(
    readonly code: "failed" | "newer" | "locked",
    message: string,
  ) {
    super(message);
    this.name = "MigrationError";
  }
}

export interface MigrateResult {
  from: number;
  to: number;
  applied: number[];
}

export interface MigrateOptions {
  /** How long to wait for another process's lock before refusing (default 15 s). */
  lockTimeoutMs?: number;
  now?: () => number;
}

const TABLE = "CREATE TABLE IF NOT EXISTS schema_migrations (id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at INTEGER NOT NULL)";

/** The highest applied migration (0 for a database that never migrated). */
export function schemaVersion(db: Database.Database): number {
  const has = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'").get();
  if (!has) return 0;
  return (db.prepare("SELECT COALESCE(MAX(id), 0) AS v FROM schema_migrations").get() as { v: number }).v;
}

/** Runs the pending migrations on an open database, under one exclusive lock. */
export function migrate(db: Database.Database, migrations: Migration[] = MIGRATIONS, opts: MigrateOptions = {}): MigrateResult {
  migrations.forEach((m, i) => {
    if (m.id !== i + 1) throw new Error(`migrations must be numbered 1, 2, 3 in order; found ${m.id} at position ${i + 1}`);
  });
  const latest = migrations.length;
  const now = opts.now ?? Date.now;
  db.pragma(`busy_timeout = ${Math.max(0, Math.floor(opts.lockTimeoutMs ?? 15_000))}`);
  try {
    db.exec("BEGIN EXCLUSIVE");
  } catch (e) {
    if ((e as { code?: string }).code?.startsWith("SQLITE_BUSY")) {
      throw new MigrationError("locked", `the database is locked by another process (waited ${opts.lockTimeoutMs ?? 15_000} ms)`);
    }
    throw e;
  }
  let from = 0;
  const applied: number[] = [];
  try {
    db.exec(TABLE);
    from = schemaVersion(db);
    if (from > latest) {
      throw new MigrationError("newer", `the database is at migration ${from}, newer than this code (${latest}): deploy the newer image or restore a backup`);
    }
    const record = db.prepare("INSERT INTO schema_migrations (id, name, applied_at) VALUES (?, ?, ?)");
    for (const m of migrations.slice(from)) {
      try {
        m.up(db);
      } catch (e) {
        throw new MigrationError("failed", `migration ${m.id} ${m.name} failed: ${(e as Error).message}`);
      }
      record.run(m.id, m.name, now());
      applied.push(m.id);
    }
    db.exec("COMMIT");
  } catch (e) {
    if (db.inTransaction) db.exec("ROLLBACK");
    throw e;
  }
  return { from, to: from + applied.length, applied };
}

/** Opens the SQLite file, migrates it and closes it (boot, before anything else opens the data). */
export function migrateFile(path: string, migrations: Migration[] = MIGRATIONS, opts: MigrateOptions = {}): MigrateResult {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  try {
    db.pragma("journal_mode = WAL");
    return migrate(db, migrations, opts);
  } finally {
    db.close();
  }
}
