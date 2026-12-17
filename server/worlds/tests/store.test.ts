import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { decodeNative, encodeNative, makeSave, parseSave } from "../src/save.ts";
import { MAX_SAVE_BYTES, NotHostError, WorldStore } from "../src/store.ts";
import { gameWrites, PNG, tempStore } from "./helpers.ts";

const state = (text: string) => decodeNative(JSON.parse(text).state) as Record<string, unknown>;

test("one world per party and game; bad slugs refused", () => {
  const t = tempStore();
  try {
    const a = t.store.world("p1", "mp-smoke");
    assert.equal(t.store.world("p1", "mp-smoke").id, a.id);
    assert.notEqual(t.store.world("p2", "mp-smoke").id, a.id);
    assert.notEqual(t.store.world("p1", "other").id, a.id);
    assert.throws(() => t.store.world("p1", "../etc"));
    assert.throws(() => t.store.world("p1", "Has Space"));
  } finally {
    t.done();
  }
});

test("save envelope: checks and native encoding round-trip", () => {
  const text = makeSave({ counter: 6, name: "x", pos: 1.5 }, { stateVersion: 2, gameVersion: "abc" });
  const p = parseSave(text);
  assert.ok(p.ok);
  assert.deepEqual(state(text), { counter: 6, name: "x", pos: 1.5 });
  assert.deepEqual(encodeNative({ a: [1, "b"] }), { type: "Dictionary", args: ["s:a", ["i:1", "s:b"]] });
  assert.equal(parseSave("nope").ok, false);
  assert.equal(parseSave(JSON.stringify({ format: "other" })).ok, false);
  const bad = JSON.parse(text);
  bad.state_version = 0;
  assert.equal(parseSave(JSON.stringify(bad)).ok, false);
  bad.state_version = 1;
  bad.reason = "whatever";
  assert.equal(parseSave(JSON.stringify(bad)).ok, false);
});

test("ingest takes the game's saves in order, skips unchanged state, rejects junk", () => {
  let now = 1000;
  const t = tempStore({ now: () => now });
  try {
    const w = t.store.world("p1", "mp-smoke");
    gameWrites(t.store, w.id, { counter: 1 }, { gameVersion: "v1", reason: "autosave" });
    gameWrites(t.store, w.id, { counter: 1 }, { gameVersion: "v1", reason: "autosave" }); // same state
    gameWrites(t.store, w.id, { counter: 2 }, { gameVersion: "v1", reason: "last-leave" });
    writeFileSync(join(t.store.outDir(w.id), "save-1-1.json"), "{broken");
    now = 5000;
    const r = t.store.ingest(w.id);
    assert.equal(r.added.length, 2);
    assert.deepEqual(r.rejected.map((x) => x.file), ["save-1-1.json"]);
    const saves = t.store.saves(w.id);
    assert.deepEqual(saves.map((s) => s.reason), ["last-leave", "autosave"]);
    assert.equal(saves[0].gameVersion, "v1");
    assert.deepEqual(state(t.store.readSave(saves[0].id)), { counter: 2 });
    assert.deepEqual(readdirSync(t.store.outDir(w.id)), [], "ingested files are removed");
    assert.equal(t.store.getWorld(w.id)!.lastPlayedAt, 5000);
  } finally {
    t.done();
  }
});

test("keeps the last 10 saves per world, files and rows", () => {
  const t = tempStore();
  try {
    const w = t.store.world("p1", "mp-smoke");
    const other = t.store.world("p1", "kit");
    t.store.addSave(other.id, makeSave({ counter: 0 }));
    for (let i = 1; i <= 14; i++) t.store.addSave(w.id, makeSave({ counter: i }));
    const saves = t.store.saves(w.id);
    assert.equal(saves.length, 10);
    assert.deepEqual(saves.map((s) => (state(t.store.readSave(s.id)) as { counter: number }).counter), [14, 13, 12, 11, 10, 9, 8, 7, 6, 5]);
    assert.equal(readdirSync(join(t.dir, "worlds", w.id, "saves")).length, 10);
    assert.equal(t.store.saves(other.id).length, 1, "other worlds keep theirs");
  } finally {
    t.done();
  }
});

test("prepareLaunch lays out every kept save newest first and returns the Godot args", () => {
  const t = tempStore();
  try {
    const w = t.store.world("p1", "mp-smoke");
    for (let i = 1; i <= 3; i++) t.store.addSave(w.id, makeSave({ counter: i }));
    mkdirSync(t.store.outDir(w.id), { recursive: true });
    writeFileSync(join(t.store.outDir(w.id), "request"), "quit"); // stale from a crash
    const l = t.store.prepareLaunch(w.id, { gameVersion: "g7", autosaveSeconds: 5 });
    assert.deepEqual(readdirSync(l.loadDir).sort(), ["00.json", "01.json", "02.json"]);
    assert.deepEqual(state(readFileSync(join(l.loadDir, "00.json"), "utf8")), { counter: 3 });
    assert.deepEqual(state(readFileSync(join(l.loadDir, "02.json"), "utf8")), { counter: 1 });
    assert.deepEqual(l.args, [`--world-out=${l.outDir}`, `--world-load=${l.loadDir}`, "--autosave=5", "--game-version=g7"]);
    assert.equal(existsSync(join(l.outDir, "request")), false);
    // A second launch replaces the candidates (no leftovers).
    t.store.addSave(w.id, makeSave({ counter: 4 }));
    const l2 = t.store.prepareLaunch(w.id);
    assert.equal(readdirSync(l2.loadDir).length, 4);
    assert.ok(l2.args.includes("--autosave=30"));
  } finally {
    t.done();
  }
});

test("the game's load report becomes the world's notice and names the save", () => {
  const t = tempStore();
  try {
    const w = t.store.world("p1", "mp-smoke");
    t.store.addSave(w.id, makeSave({ counter: 1 }));
    t.store.addSave(w.id, makeSave({ counter: 2 }, { stateVersion: 9 }));
    const l = t.store.prepareLaunch(w.id);
    const notice = "The latest save could not load (newer), so the world continues from an older save (01.json).";
    writeFileSync(join(l.outDir, "loaded.json"), JSON.stringify({ ok: true, file: "01.json", migrated_from: 0, game_version: "", saved_at: 1, skipped: [{ file: "00.json", error: "newer" }], notice }));
    const r = t.store.ingest(w.id);
    assert.equal(r.loaded?.saveId, l.candidates[1].saveId);
    assert.equal(t.store.listWorlds("p1")[0].notice, notice);
  } finally {
    t.done();
  }
});

test("restore: host only, makes an old save the latest and keeps history", () => {
  const t = tempStore();
  try {
    const w = t.store.world("p1", "mp-smoke");
    const first = t.store.addSave(w.id, makeSave({ counter: 1 }))!;
    t.store.addSave(w.id, makeSave({ counter: 2 }));
    assert.throws(() => t.store.restore(w.id, first.id, { isHost: false }), NotHostError);
    const other = t.store.world("p2", "mp-smoke");
    assert.throws(() => t.store.restore(other.id, first.id, { isHost: true }), /no save/);
    const row = t.store.restore(w.id, first.id, { isHost: true });
    assert.equal(row.reason, "restore");
    assert.equal(row.restoredFrom, first.id);
    const saves = t.store.saves(w.id);
    assert.equal(saves.length, 3);
    assert.equal(saves[0].id, row.id);
    assert.deepEqual(state(t.store.readSave(saves[0].id)), { counter: 1 });
  } finally {
    t.done();
  }
});

test("listWorlds: last played first, with the latest save and thumbnail flag", () => {
  let now = 1;
  const t = tempStore({ now: () => now });
  try {
    const a = t.store.world("p1", "alpha");
    now = 2;
    const b = t.store.world("p1", "beta");
    now = 3;
    t.store.addSave(a.id, makeSave({ n: 1 }, { gameVersion: "va" }));
    t.store.setThumbnail(a.id, PNG);
    const list = t.store.listWorlds("p1");
    assert.deepEqual(list.map((x) => x.gameSlug), ["alpha", "beta"]);
    assert.equal(list[0].latest?.gameVersion, "va");
    assert.equal(list[0].hasThumbnail, true);
    assert.equal(list[1].latest, null);
    assert.deepEqual(t.store.listWorlds("nobody"), []);
    assert.throws(() => t.store.setThumbnail(b.id, Buffer.from("not a png at all, really not")));
    assert.throws(() => t.store.setThumbnail(b.id, Buffer.concat([PNG, Buffer.alloc(600 * 1024)])));
  } finally {
    t.done();
  }
});

test("the index survives reopening the database", () => {
  const t = tempStore();
  const w = t.store.world("p1", "mp-smoke");
  t.store.addSave(w.id, makeSave({ counter: 3 }));
  t.store.close();
  const again = new WorldStore({ dataDir: t.dir });
  try {
    assert.equal(again.world("p1", "mp-smoke").id, w.id);
    assert.equal(again.saves(w.id).length, 1);
  } finally {
    again.close();
    rmSync(t.dir, { recursive: true, force: true });
  }
});

test("restore drops what an older launch still writes, and the next launch starts on the restore", () => {
  const t = tempStore();
  try {
    const w = t.store.world("p1", "mp-smoke");
    const old = t.store.addSave(w.id, makeSave({ counter: 1 }))!;
    t.store.addSave(w.id, makeSave({ counter: 2 }));
    const running = t.store.prepareLaunch(w.id);
    t.store.restore(w.id, old.id, { isHost: true });
    // The still-running server autosaves and then writes its stop save.
    writeFileSync(join(running.outDir, "save-1-1.json"), makeSave({ counter: 3 }, { reason: "autosave" }));
    writeFileSync(join(running.outDir, "save-2-2.json"), makeSave({ counter: 3 }, { reason: "stop" }));
    const r = t.store.ingest(w.id, running.outDir);
    assert.equal(r.added.length, 0);
    assert.equal(r.discarded, 2);
    assert.notEqual(t.store.outDir(w.id), running.outDir);
    const next = t.store.prepareLaunch(w.id);
    assert.deepEqual(state(readFileSync(join(next.loadDir, "00.json"), "utf8")), { counter: 1 });
    assert.equal(existsSync(running.outDir), false, "old launch dir removed");
  } finally {
    t.done();
  }
});

test("prepareLaunch clears half-written files; oversized saves are rejected unread", () => {
  const t = tempStore();
  try {
    const w = t.store.world("p1", "mp-smoke");
    const out = t.store.outDir(w.id);
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, "save-1-1.json.tmp"), "{half");
    writeFileSync(join(out, "loaded.json.tmp"), "{half");
    t.store.prepareLaunch(w.id);
    assert.deepEqual(readdirSync(out), []);
    writeFileSync(join(out, "save-3-3.json"), Buffer.alloc(MAX_SAVE_BYTES + 1, 32));
    const r = t.store.ingest(w.id);
    assert.equal(r.added.length, 0);
    assert.match(r.rejected[0]?.error ?? "", /bigger than/);
  } finally {
    t.done();
  }
});
