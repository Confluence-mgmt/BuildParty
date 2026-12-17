// T-40 unit tests: what a backup holds, its manifest and hashes, unchanged
// games not bundled twice, restore into an empty data dir, refusal to
// overwrite a live one without --force, tampered blobs refused before
// anything is written, retention pruning and blob clean-up, the scheduler.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { GameStore, LocalObjectStore, git, type ObjectStore } from "../../gamestore/src/index.ts";
import { runBackup, listBackups, prune, restore, restoreOnBoot, startBackups, defaultPaths, MANIFEST_PREFIX, BLOB_PREFIX, type DataPaths } from "../src/index.ts";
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
  for (const want of ["db:buildparty.sqlite", "worlds:worlds.db", "worlds:worlds/w1/saves/s1.json", "worlds:worlds/w1/thumb.png", "side:callouts/p_one/shots/a.jpg", "side:playtests/game-a.json", "play:game-a/index.html", "data:objects/builds/game-a/v1/index.html", "games:game-a.git.bundle", "games:game-a.git/buildparty.json", "games:game-a/wip.gd"])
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

test("CLI restore --data <dir> reads the server's backups and writes every folder under <dir> only", async () => {
  const { paths } = seed();
  const env = { DATABASE_PATH: paths.databasePath };
  const io = { env, log: () => {}, err: () => {} };
  assert.equal(await main(["run"], io), 0);
  const scratch = join(tmp("bp-backup-scratch-"), "data");
  // GAMES_DIR/WORLDS_DIR of the live server must not be touched by a scratch restore.
  const live = { ...env, GAMES_DIR: paths.gamesDir, WORLDS_DIR: paths.worldsDir, PLAY_DIR: join(paths.dataDir, "play") };
  const before = files(paths.gamesDir);
  const out: string[] = [];
  assert.equal(await main(["restore", "--at", "latest", "--data", scratch], { env: live, log: (l) => out.push(l), err: (l) => out.push(l) }), 0, out.join("\n"));
  assert.ok(existsSync(join(scratch, "buildparty.sqlite")));
  assert.ok(existsSync(join(scratch, "games", "game-a.git", "HEAD")));
  assert.ok(existsSync(join(scratch, "worlds", "worlds", "w1", "saves", "s1.json")));
  assert.deepEqual(files(paths.gamesDir), before, "live games untouched");
  assert.ok(!readdirSync(paths.gamesDir).some((n) => n.startsWith(".pre-restore")));
  assert.equal(await main(["list", "--data", scratch], io), 2, "--data is only for restore");
});

test("callouts and playtests next to a custom GAMES_DIR, and a custom PLAY_DIR, are backed up and restored there", async () => {
  const root = tmp("bp-backup-custom-");
  const paths = defaultPaths(join(root, "db", "buildparty.sqlite"), { gamesDir: join(root, "store", "games"), playDir: join(root, "served") });
  mkdirSync(paths.dataDir, { recursive: true });
  new DatabaseSync(paths.databasePath).close();
  write(join(root, "store"), "callouts/p1/shots/a.jpg", "jpg");
  write(join(root, "store"), "playtests/g.json", "{}");
  write(paths.playDir, "g/index.html", "<p>");
  const objects = new LocalObjectStore(tmp("bp-backup-store-"));
  const m = await runBackup({ paths, objects, reason: "manual" });
  const names = m.entries.map((e) => `${e.area}:${e.path}`);
  for (const want of ["side:callouts/p1/shots/a.jpg", "side:playtests/g.json", "play:g/index.html"]) assert.ok(names.includes(want), `${want} in ${names.join(", ")}`);
  rmSync(root, { recursive: true, force: true });
  await restore({ objects, paths, at: "latest" });
  assert.equal(readFileSync(join(root, "store", "callouts/p1/shots/a.jpg"), "utf8"), "jpg");
  assert.equal(readFileSync(join(paths.playDir, "g/index.html"), "utf8"), "<p>");
});

test("a manifest with a path out of its folder is refused", async () => {
  const { paths } = seed();
  const objects = new LocalObjectStore(tmp("bp-backup-store-"));
  const m = await runBackup({ paths, objects, reason: "manual" });
  const meta = m.entries.find((e) => e.path === "game-a.git/buildparty.json")!;
  for (const [area, bad] of [["db", "../escape.txt"], ["db", "/etc/passwd"], ["db", "a/../../b"], ["db", "a//b"], ["games", "game-a.git/config"], ["games", "game-a/.git/config"], ["games", "other/x.gd"], ["games", "game-a"]] as const) {
    const t = structuredClone(m);
    t.entries.push({ ...meta, area, path: bad });
    await objects.put(`${MANIFEST_PREFIX}${m.id}.json`, Buffer.from(JSON.stringify(t)));
    rmSync(paths.dataDir, { recursive: true, force: true });
    await assert.rejects(restore({ objects, paths, at: "latest" }), /bad path/, `${area}:${bad}`);
  }
});

test("restore never writes or deletes through a symlinked folder that leads out of the data dir", async () => {
  const { paths, store } = seed();
  const outside = tmp("bp-backup-outside-");
  // A game commits a symlink to a folder outside the data dir.
  symlinkSync(outside, join(store.workspaceDir("game-a"), "assets-link"));
  store.commit("game-a", "a symlink");
  const objects = new LocalObjectStore(tmp("bp-backup-store-"));
  const m = await runBackup({ paths, objects, reason: "manual" });
  const t = structuredClone(m);
  const blob = t.entries.find((e) => e.path === "game-a.git/buildparty.json")!;
  t.entries.push({ ...blob, path: "game-a/assets-link/evil.txt" });
  await objects.put(`${MANIFEST_PREFIX}${m.id}.json`, Buffer.from(JSON.stringify(t)));
  rmSync(paths.dataDir, { recursive: true, force: true });
  await assert.rejects(restore({ objects, paths, at: "latest" }), /symlink/);
  assert.deepEqual(readdirSync(outside), [], "nothing written outside");
  // A deeper path through the same link: not even a folder is made outside.
  t.entries[t.entries.length - 1] = { ...blob, path: "game-a/assets-link/sub/deeper/evil.txt" };
  await objects.put(`${MANIFEST_PREFIX}${m.id}.json`, Buffer.from(JSON.stringify(t)));
  rmSync(paths.dataDir, { recursive: true, force: true });
  await assert.rejects(restore({ objects, paths, at: "latest" }), /symlink/);
  assert.deepEqual(readdirSync(outside), [], "no folder made outside");
  // Deletions too.
  writeFileSync(join(outside, "keep.txt"), "mine");
  const d = structuredClone(m);
  d.games[0].deleted = ["assets-link/keep.txt"];
  await objects.put(`${MANIFEST_PREFIX}${m.id}.json`, Buffer.from(JSON.stringify(d)));
  rmSync(paths.dataDir, { recursive: true, force: true });
  await assert.rejects(restore({ objects, paths, at: "latest" }), /symlink/);
  assert.equal(readFileSync(join(outside, "keep.txt"), "utf8"), "mine");
});

test("a backup is skipped, not written, when the backup disk is short of free space", async () => {
  const { paths } = seed();
  const dir = tmp("bp-backup-store-");
  const objects = new LocalObjectStore(dir);
  await assert.rejects(runBackup({ paths, objects, reason: "interval", minFreeBytes: Number.MAX_SAFE_INTEGER }), /skipped: only .* free/);
  assert.deepEqual(await listBackups(objects), []);
});

test("stop() is bounded as a whole, even with a slow backup already running", async () => {
  const { paths } = seed();
  class Slow extends LocalObjectStore {
    async put(k: string, b: Buffer) {
      await new Promise((r) => setTimeout(r, 400));
      return super.put(k, b);
    }
  }
  const objects = new Slow(tmp("bp-backup-store-"));
  const logs: string[] = [];
  const s = startBackups({ paths, objects, everyMs: 20, log: (l) => logs.push(l) });
  await new Promise((r) => setTimeout(r, 60)); // an interval backup is now uploading slowly
  const t0 = Date.now();
  await s.stop({ final: true, timeoutMs: 500 });
  const took = Date.now() - t0;
  assert.ok(took < 900, `stop took ${took} ms`);
  assert.ok(logs.some((l) => /still running after 500 ms/.test(l)), logs.join("\n"));
});

test("BACKUP_RESTORE_AT restores before the server starts, once per value", async () => {
  const { paths } = seed();
  const backupDir = tmp("bp-backup-store-");
  const env = { DATABASE_PATH: paths.databasePath, BACKUP_DIR: backupDir };
  await runBackup({ paths, objects: new LocalObjectStore(backupDir), reason: "manual" });
  // The data changes after the backup (the bad write we want to undo).
  const db = new DatabaseSync(paths.databasePath);
  db.exec("DELETE FROM parties");
  db.close();
  assert.equal(await restoreOnBoot(env, paths, () => {}), undefined, "unset: nothing happens");
  // "latest" would be the restart's own shutdown backup: refused.
  await assert.rejects(restoreOnBoot({ ...env, BACKUP_RESTORE_AT: "latest" }, paths, () => {}), /latest is refused/);
  const id = (await listBackups(new LocalObjectStore(backupDir))).at(-1)!.id;
  // Even with a newer backup of the bad data (the restart's shutdown backup), the id given is the one restored.
  await runBackup({ paths, objects: new LocalObjectStore(backupDir), reason: "shutdown", now: () => Date.now() + 5_000 });
  const r = await restoreOnBoot({ ...env, BACKUP_RESTORE_AT: id }, paths, () => {});
  assert.ok(r?.movedAside, "the data that was there is kept aside");
  const back = new DatabaseSync(paths.databasePath);
  assert.equal((back.prepare("SELECT COUNT(*) AS n FROM parties").get() as { n: number }).n, 2);
  back.exec("DELETE FROM parties WHERE id = 'p_two'");
  back.close();
  // A restart with the same secret still set does not restore again.
  assert.equal(await restoreOnBoot({ ...env, BACKUP_RESTORE_AT: id }, paths, () => {}), undefined);
  const again = new DatabaseSync(paths.databasePath);
  assert.equal((again.prepare("SELECT COUNT(*) AS n FROM parties").get() as { n: number }).n, 1);
  again.close();
  await assert.rejects(restoreOnBoot({ ...env, BACKUP_RESTORE_AT: "1999-01-01T00:00:00Z" }, paths, () => {}), /no backup at or before/);
});

test("the backup code needs no npm package (the image installs none for it)", () => {
  const dir = join(import.meta.dirname, "..", "src");
  for (const f of readdirSync(dir)) {
    const src = readFileSync(join(dir, f), "utf8");
    for (const m of src.matchAll(/from "([^"]+)"/g)) assert.ok(m[1].startsWith("node:") || m[1].startsWith("."), `${f} imports ${m[1]}`);
  }
  // The CLI finds tsx in server/app, which every install has.
  assert.match(readFileSync(join(import.meta.dirname, "..", "bin", "backup.mjs"), "utf8"), /\.\.\/\.\.\/app\/package\.json/);
});

test("a damaged SQLite database is not backed up (it must not become the newest backup)", async () => {
  const { paths } = seed();
  const objects = new LocalObjectStore(tmp("bp-backup-store-"));
  // Make the file big enough that a page in the middle can be trashed, then trash it.
  const db = new DatabaseSync(paths.databasePath);
  db.exec("PRAGMA journal_mode = DELETE; CREATE TABLE big (x TEXT); WITH RECURSIVE c(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM c WHERE i < 2000) INSERT INTO big SELECT hex(randomblob(200)) FROM c; CREATE INDEX bx ON big(x);");
  db.close();
  const raw = readFileSync(paths.databasePath);
  raw.fill(0x41, 4096 * 3, 4096 * 6);
  writeFileSync(paths.databasePath, raw);
  await assert.rejects(runBackup({ paths, objects, reason: "interval" }), /SQLite check failed|malformed|not a database/);
  assert.deepEqual(await listBackups(objects), []);
});
