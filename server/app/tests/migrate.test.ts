/**
 * T-44: database migrations run on boot, behind a lock, and the server
 * refuses to start when one fails (decision 0044).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { MIGRATIONS, migrate, migrateFile, MigrationError, schemaVersion, type Migration } from "../src/migrate.ts";
import { Store } from "../src/db.ts";
import { tmpDb } from "./helpers.ts";

const appDir = fileURLToPath(new URL("..", import.meta.url));
const latest = MIGRATIONS[MIGRATIONS.length - 1]!.id;

test("a fresh database migrates to the latest version, and a second run does nothing", () => {
  const path = tmpDb();
  const first = migrateFile(path);
  assert.equal(first.from, 0);
  assert.equal(first.to, latest);
  assert.deepEqual(first.applied, MIGRATIONS.map((m) => m.id));
  const again = migrateFile(path);
  assert.deepEqual(again.applied, []);
  assert.equal(again.to, latest);
  // The party store opens the migrated file as before.
  const store = new Store(path);
  assert.deepEqual(store.partyIds(), []);
  store.close();
});

test("migration 1 adopts a database made before migrations existed", () => {
  const path = tmpDb();
  new Store(path).close(); // the old boot path: Store made the schema itself
  const r = migrateFile(path);
  assert.deepEqual(r.applied, MIGRATIONS.map((m) => m.id));
  const db = new Database(path);
  assert.equal(schemaVersion(db), latest);
  db.close();
});

test("a failing migration rolls back the whole run, records nothing and throws", () => {
  const db = new Database(":memory:");
  const steps: Migration[] = [
    { id: 1, name: "one", up: (d) => d.exec("CREATE TABLE a (x)") },
    { id: 2, name: "two", up: (d) => { d.exec("CREATE TABLE b (x)"); throw new Error("boom"); } },
  ];
  assert.throws(() => migrate(db, steps), (e: unknown) => e instanceof MigrationError && e.code === "failed" && /2 two.*boom/.test(e.message));
  assert.equal(schemaVersion(db), 0);
  const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('a','b')").all() as { name: string }[]).map((t) => t.name);
  assert.deepEqual(tables, []);
});

test("a database newer than this code refuses", () => {
  const db = new Database(":memory:");
  migrate(db, [{ id: 1, name: "one", up: () => {} }, { id: 2, name: "two", up: () => {} }]);
  assert.throws(() => migrate(db, [{ id: 1, name: "one", up: () => {} }]), (e: unknown) => e instanceof MigrationError && e.code === "newer");
});

test("migrations must be numbered 1, 2, 3 with no gaps", () => {
  const db = new Database(":memory:");
  assert.throws(() => migrate(db, [{ id: 1, name: "a", up: () => {} }, { id: 3, name: "c", up: () => {} }]), /numbered/);
  assert.deepEqual(MIGRATIONS.map((m) => m.id), MIGRATIONS.map((_, i) => i + 1));
});

test("a held lock refuses after its timeout instead of migrating alongside", () => {
  const path = tmpDb();
  migrateFile(path);
  const holder = new Database(path);
  holder.pragma("journal_mode = WAL");
  holder.exec("BEGIN EXCLUSIVE");
  try {
    const t0 = Date.now();
    assert.throws(() => migrateFile(path, MIGRATIONS, { lockTimeoutMs: 300 }), (e: unknown) => e instanceof MigrationError && e.code === "locked");
    assert.ok(Date.now() - t0 >= 250, "waited for the lock first");
  } finally {
    holder.exec("ROLLBACK");
    holder.close();
  }
  assert.deepEqual(migrateFile(path).applied, []);
});

async function bootExit(path: string): Promise<{ code: number | null; out: string }> {
  const child = spawn(process.execPath, ["--import", "tsx", "src/main.ts"], {
    cwd: appDir,
    env: { ...process.env, PORT: "0", HOST: "127.0.0.1", DATABASE_PATH: path, BACKUP_EVERY_MINUTES: "0" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let out = "";
  child.stdout!.on("data", (d) => (out += d));
  child.stderr!.on("data", (d) => (out += d));
  const code = await new Promise<number | null>((r) => child.on("exit", (c) => r(c)));
  return { code, out };
}

test("boot refuses to start on a failed migration (exit code 1, nothing listens)", async () => {
  // member_tokens as a view: migration 1's ALTER TABLE fails.
  const path = tmpDb();
  const db = new Database(path);
  db.exec("CREATE VIEW member_tokens AS SELECT 1 AS token_hash");
  db.close();
  const { code, out } = await bootExit(path);
  assert.equal(code, 1, out);
  assert.match(out, /refusing to start: migration 1 .* failed/);
  assert.doesNotMatch(out, /party server on/);
  const after = new Database(path);
  assert.equal(schemaVersion(after), 0, "nothing recorded");
  after.close();
});

test("boot refuses to start on a database newer than the code", async () => {
  const path = tmpDb();
  const db = new Database(path);
  migrate(db, [...MIGRATIONS, { id: latest + 1, name: "from the future", up: () => {} }]);
  db.close();
  const { code, out } = await bootExit(path);
  assert.equal(code, 1, out);
  assert.match(out, /refusing to start: the database is at migration/);
  assert.doesNotMatch(out, /party server on/);
});

test("a migrated database is left to its migrations when a Store opens it", () => {
  const path = tmpDb();
  const db = new Database(path);
  migrate(db, [...MIGRATIONS, { id: latest + 1, name: "drop buddy_memory", up: (d) => d.exec("DROP TABLE buddy_memory") }]);
  db.close();
  new Store(path).close();
  const check = new Database(path);
  assert.equal(check.prepare("SELECT 1 FROM sqlite_master WHERE name = 'buddy_memory'").get(), undefined, "the baseline did not re-create it");
  check.close();
});
