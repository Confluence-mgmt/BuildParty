// T-40 unit tests: what a backup holds, its manifest and hashes, unchanged
// games not bundled twice, restore into an empty data dir, refusal to
// overwrite a live one without --force, tampered blobs refused before
// anything is written, retention pruning and blob clean-up, the scheduler.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { GameStore, LocalObjectStore, git, type ObjectStore } from "../../gamestore/src/index.ts";
import { runBackup, listBackups, prune, restore, startBackups, defaultPaths, MANIFEST_PREFIX, BLOB_PREFIX, type DataPaths } from "../src/index.ts";
import { main } from "../src/cli.ts";

const REPO = join(import.meta.dirname, "..", "..", "..");
const tmp = (p: string) => mkdtempSync(join(tmpdir(), p));
const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const write = (root: string, rel: string, body: string | Buffer) => {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), body);
};

/** A store that counts puts, to see what a backup uploads. */
class Counting implements ObjectStore {
  puts: string[] = [];
  constructor(readonly inner: ObjectStore) {}
  get describe() {
    return this.inner.describe;
  }
  async put(k: string, b: Buffer) {
    this.puts.push(k);
    return this.inner.put(k, b);
  }
  get(k: string) {
    return this.inner.get(k);
  }
  list(p: string) {
    return this.inner.list(p);
  }
  delete(k: string) {
    return this.inner.delete(k);
  }
}

/** A data dir laid out like the party server's: databases, a game, world saves, shots, playtests, builds. */
function seed(): { paths: DataPaths; store: GameStore } {
  const data = tmp("bp-backup-data-");
  const paths = defaultPaths(join(data, "buildparty.sqlite"));
  const db = new DatabaseSync(paths.databasePath);
  db.exec("PRAGMA journal_mode = WAL; CREATE TABLE parties (id TEXT PRIMARY KEY, n INTEGER); INSERT INTO parties VALUES ('p_one', 1), ('p_two', 2);");
  db.close();
  mkdirSync(paths.worldsDir, { recursive: true });
  const wdb = new DatabaseSync(join(paths.worldsDir, "worlds.db"));
  wdb.exec("CREATE TABLE worlds (id TEXT PRIMARY KEY); INSERT INTO worlds VALUES ('w1');");
  wdb.close();
  write(paths.worldsDir, "worlds/w1/saves/s1.json", '{"state":1}');
  write(paths.worldsDir, "worlds/w1/thumb.png", Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]));
  write(paths.worldsDir, "worlds/w1/live/out-1/autosave.json", "transient");
  write(paths.dataDir, "callouts/p_one/shots/a.jpg", Buffer.from([0xff, 0xd8, 0xff, 9]));
  write(paths.dataDir, "playtests/game-a.json", '{"notes":[]}');
  write(paths.dataDir, "play/game-a/index.html", "<title>a</title>");
  write(paths.dataDir, "objects/builds/game-a/v1/index.html", "<title>a v1</title>");
  write(paths.dataDir, "builds/game-a/t1/log.txt", "derived, not backed up");
  write(paths.dataDir, "live-patches/x.pck", "derived");
  const store = new GameStore({ root: paths.gamesDir });
  store.create("game-a", { fromKit: join(REPO, "games", "smoke"), kitName: "smoke" }, { credits: ["Ana"] });
  store.tag("game-a", "bp-v1");
  return { paths, store };
}

function files(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string, rel: string) => {
    for (const n of readdirSync(d, { withFileTypes: true })) {
      const r = rel ? `${rel}/${n.name}` : n.name;
      if (n.isDirectory()) walk(join(d, n.name), r);
      else out[r] = sha(readFileSync(join(d, n.name)));
    }
  };
  if (existsSync(root)) walk(root, "");
  return out;
}

test("a backup has a manifest with a hash for every file, skips derived folders, and restores into an empty data dir", async () => {
  const { paths, store } = seed();
  // Uncommitted work in the game's workspace is kept too.
  write(store.workspaceDir("game-a"), "wip.gd", "extends Node\n");
  const objects = new Counting(new LocalObjectStore(tmp("bp-backup-store-")));
  const m = await runBackup({ paths, objects, reason: "manual" });
  assert.equal(m.format, "buildparty-backup/1");
  for (const e of m.entries) {
    assert.match(e.sha256, /^[0-9a-f]{64}$/);
    const blob = await objects.get(`${BLOB_PREFIX}${e.sha256.slice(0, 2)}/${e.sha256}`);
    assert.ok(blob, `blob for ${e.area}:${e.path}`);
    assert.equal(sha(blob), e.sha256);
    assert.equal(blob.length, e.size);
  }
  const names = m.entries.map((e) => `${e.area}:${e.path}`);
  for (const want of ["db:buildparty.sqlite", "worlds:worlds.db", "worlds:worlds/w1/saves/s1.json", "worlds:worlds/w1/thumb.png", "data:callouts/p_one/shots/a.jpg", "data:playtests/game-a.json", "data:play/game-a/index.html", "data:objects/builds/game-a/v1/index.html", "games:game-a.git.bundle", "games:game-a.git/buildparty.json", "games:game-a/wip.gd"])
    assert.ok(names.includes(want), `${want} in ${names.join(", ")}`);
  for (const not of ["worlds:worlds/w1/live/out-1/autosave.json", "data:builds/game-a/t1/log.txt", "data:live-patches/x.pck"]) assert.ok(!names.includes(not), `${not} skipped`);
  assert.deepEqual(m.games.map((g) => g.id), ["game-a"]);

  // Wipe and restore.
  const before = { ws: files(store.workspaceDir("game-a")), saves: files(join(paths.worldsDir, "worlds", "w1")), head: git(["rev-parse", "main"], { gitDir: store.repoDir("game-a") }) };
  rmSync(paths.dataDir, { recursive: true, force: true });
  const r = await restore({ objects, paths, at: "latest" });
  assert.equal(r.manifest.id, m.id);
  const db = new DatabaseSync(paths.databasePath);
  assert.deepEqual(db.prepare("SELECT id FROM parties ORDER BY id").all().map((x) => x.id), ["p_one", "p_two"]);
  db.close();
  const back = new GameStore({ root: paths.gamesDir });
  assert.equal(git(["rev-parse", "main"], { gitDir: back.repoDir("game-a") }), before.head);
  assert.deepEqual(back.listVersions("game-a").map((v) => v.version), ["bp-v1"]);
  assert.deepEqual(back.meta("game-a").credits, ["Ana"]);
  assert.ok(back.isWorkspace("game-a"));
  const ws = files(back.workspaceDir("game-a"));
  for (const [k, v] of Object.entries(before.ws)) if (!k.startsWith(".git") && !k.startsWith(".godot/")) assert.equal(ws[k], v, k);
  assert.equal(readFileSync(join(back.workspaceDir("game-a"), "wip.gd"), "utf8"), "extends Node\n");
  const saves = files(join(paths.worldsDir, "worlds", "w1"));
  assert.equal(saves["saves/s1.json"], before.saves["saves/s1.json"]);
  assert.equal(saves["thumb.png"], before.saves["thumb.png"]);
  assert.ok(!existsSync(join(paths.dataDir, "builds")));
});

test("a second backup does not bundle or upload an unchanged game again; a changed one is bundled", async () => {
  const { paths, store } = seed();
  const objects = new Counting(new LocalObjectStore(tmp("bp-backup-store-")));
  const first = await runBackup({ paths, objects, reason: "interval" });
  objects.puts = [];
  const second = await runBackup({ paths, objects, reason: "interval", now: () => Date.parse(first.createdAt) + 60_000 });
  const bundle = (m: typeof first) => m.entries.find((e) => e.path === "game-a.git.bundle")!.sha256;
  assert.equal(bundle(second), bundle(first));
  assert.equal(second.games[0].reused, true);
  // Only the manifest, the pending marker and the SQLite snapshots (whose bytes may differ) are written.
  assert.ok(!objects.puts.some((k) => k.includes(bundle(first))), objects.puts.join(", "));
  assert.ok(!objects.puts.some((k) => k.endsWith(sha('{"state":1}'))), "unchanged save not uploaded again");
  write(store.workspaceDir("game-a"), "new.gd", "extends Node\n");
  store.commit("game-a", "a change");
  const third = await runBackup({ paths, objects, reason: "interval", now: () => Date.parse(first.createdAt) + 120_000 });
  assert.notEqual(bundle(third), bundle(first));
  assert.equal(third.games[0].reused, false);
});

test("restore refuses a data dir that has data, unless --force, which moves the old data aside", async () => {
  const { paths } = seed();
  const objects = new LocalObjectStore(tmp("bp-backup-store-"));
  await runBackup({ paths, objects, reason: "manual" });
  await assert.rejects(restore({ objects, paths, at: "latest" }), /not empty.*--force/s);
  // Still the live data, untouched.
  assert.ok(existsSync(join(paths.dataDir, "builds", "game-a", "t1", "log.txt")));
  const r = await restore({ objects, paths, at: "latest", force: true });
  assert.ok(r.movedAside && existsSync(join(r.movedAside, "builds", "game-a", "t1", "log.txt")), "old data kept aside");
  assert.ok(existsSync(paths.databasePath));
  assert.ok(!existsSync(join(paths.dataDir, "builds")));
});

test("an empty data dir may hold lost+found and the local backup folder", async () => {
  const { paths } = seed();
  const backupDir = join(paths.dataDir, "backups");
  const objects = new LocalObjectStore(backupDir);
  await runBackup({ paths, objects, reason: "manual" });
  for (const n of readdirSync(paths.dataDir)) if (n !== "backups") rmSync(join(paths.dataDir, n), { recursive: true });
  mkdirSync(join(paths.dataDir, "lost+found"));
  await restore({ objects, paths, at: "latest", backupDir });
  assert.ok(existsSync(paths.databasePath));
  assert.ok(existsSync(join(backupDir, MANIFEST_PREFIX)), "backups still there");
});

test("a tampered blob fails the hash check before anything is written", async () => {
  const { paths } = seed();
  const root = tmp("bp-backup-store-");
  const objects = new LocalObjectStore(root);
  const m = await runBackup({ paths, objects, reason: "manual" });
  const save = m.entries.find((e) => e.path === "worlds/w1/saves/s1.json")!;
  await objects.put(`${BLOB_PREFIX}${save.sha256.slice(0, 2)}/${save.sha256}`, Buffer.from('{"state":666}'));
  rmSync(paths.dataDir, { recursive: true, force: true });
  await assert.rejects(restore({ objects, paths, at: "latest" }), /hash mismatch.*worlds\/w1\/saves\/s1\.json/);
  assert.ok(!existsSync(paths.databasePath), "nothing restored");
  assert.ok(!existsSync(paths.gamesDir));
});

test("--at picks the newest backup at or before the time", async () => {
  const { paths } = seed();
  const objects = new LocalObjectStore(tmp("bp-backup-store-"));
  const t0 = Date.parse("2026-12-10T10:00:00Z");
  await runBackup({ paths, objects, reason: "interval", now: () => t0 });
  write(paths.worldsDir, "worlds/w1/saves/s2.json", '{"state":2}');
  await runBackup({ paths, objects, reason: "interval", now: () => t0 + 3_600_000 });
  assert.equal((await listBackups(objects)).length, 2);
  rmSync(paths.dataDir, { recursive: true, force: true });
  await restore({ objects, paths, at: "2026-12-10T10:30:00Z" });
  assert.ok(existsSync(join(paths.worldsDir, "worlds/w1/saves/s1.json")));
  assert.ok(!existsSync(join(paths.worldsDir, "worlds/w1/saves/s2.json")), "the later save is not in the earlier backup");
  rmSync(paths.dataDir, { recursive: true, force: true });
  await assert.rejects(restore({ objects, paths, at: "2026-12-01T00:00:00Z" }), /no backup at or before/);
});

test("prune drops backups outside retention and the blobs only they used", async () => {
  const { paths } = seed();
  const objects = new LocalObjectStore(tmp("bp-backup-store-"));
  const old = Date.parse("2026-06-01T00:00:00Z");
  await runBackup({ paths, objects, reason: "interval", now: () => old });
  write(paths.worldsDir, "worlds/w1/saves/only-old.json", '{"old":true}');
  await runBackup({ paths, objects, reason: "interval", now: () => old + 60_000 });
  rmSync(join(paths.worldsDir, "worlds/w1/saves/only-old.json"));
  const now = Date.parse("2026-12-17T12:00:00Z");
  await runBackup({ paths, objects, reason: "interval", now: () => now });
  const r = await prune({ objects, now: () => now });
  assert.equal(r.removed.length, 2);
  assert.equal((await listBackups(objects)).length, 1);
  assert.equal(await objects.get(`${BLOB_PREFIX}${sha('{"old":true}').slice(0, 2)}/${sha('{"old":true}')}`), undefined, "orphan blob deleted");
  // The kept backup still restores.
  rmSync(paths.dataDir, { recursive: true, force: true });
  await restore({ objects, paths, at: "latest" });
  assert.ok(existsSync(join(paths.worldsDir, "worlds/w1/saves/s1.json")));
});

test("prune keeps blobs while another backup is in progress", async () => {
  const { paths } = seed();
  const objects = new LocalObjectStore(tmp("bp-backup-store-"));
  const now = Date.parse("2026-12-17T12:00:00Z");
  await objects.put(`${BLOB_PREFIX}ab/${"ab".repeat(32)}`, Buffer.from("half-done backup's blob"));
  await objects.put(`backups/pending/${new Date(now - 60_000).toISOString().replace(/[:.]/g, "-")}.json`, Buffer.from("{}"));
  await runBackup({ paths, objects, reason: "interval", now: () => now });
  const r = await prune({ objects, now: () => now });
  assert.equal(r.blobsSkipped, true);
  assert.ok(await objects.get(`${BLOB_PREFIX}ab/${"ab".repeat(32)}`));
});

test("the scheduler backs up every N minutes, once at a time, and once more on stop", async () => {
  const { paths } = seed();
  const objects = new LocalObjectStore(tmp("bp-backup-store-"));
  const logs: string[] = [];
  const s = startBackups({ paths, objects, everyMs: 150, log: (l) => logs.push(l) });
  await new Promise((r) => setTimeout(r, 500));
  await s.stop({ final: true });
  const done = logs.filter((l) => /backup .* done/.test(l));
  assert.ok(done.length >= 2, logs.join("\n"));
  assert.match(done.at(-1)!, /\(shutdown\)/);
  // Retention keeps the newest of the hour (the earlier ones of this hour were pruned).
  const all = await listBackups(objects);
  const last = JSON.parse((await objects.get(`${MANIFEST_PREFIX}${all.at(-1)!.id}.json`))!.toString("utf8"));
  assert.equal(last.reason, "shutdown");
  const n = logs.length;
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(logs.length, n, "no backups after stop");
});

test("CLI: backup run, list, then restore --at into an empty dir; restore over data exits 1 without --force", async () => {
  const { paths } = seed();
  const store = tmp("bp-backup-store-");
  const env = { DATABASE_PATH: paths.databasePath, BACKUP_DIR: store };
  const out: string[] = [];
  const io = { env, log: (s: string) => out.push(s), err: (s: string) => out.push(s) };
  assert.equal(await main(["run"], io), 0);
  assert.equal(await main(["list"], io), 0);
  assert.match(out.join("\n"), /\d{4}-\d\d-\d\dT.* manual/);
  assert.equal(await main(["restore", "--at", "latest"], io), 1);
  assert.match(out.at(-1)!, /--force/);
  rmSync(paths.dataDir, { recursive: true, force: true });
  assert.equal(await main(["restore", "--at", new Date(Date.now() + 60_000).toISOString()], io), 0);
  assert.ok(existsSync(paths.databasePath));
  assert.equal(await main(["restore"], io), 2, "--at is required");
});
