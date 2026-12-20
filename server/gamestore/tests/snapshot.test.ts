// T-97: GameStore.snapshot reads a version's files with a few git processes,
// not two per file (publish scanned every file one spawn at a time: a minute on a busy runner).
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { NotFoundError } from "../src/store.ts";
import { newStore, tinyKit, write } from "./helpers.ts";

test("a snapshot reads the same bytes as read(), for every file at that version, and nothing else", () => {
  const { store } = newStore();
  store.create("g1", { fromKit: tinyKit() });
  const ws = store.workspace("g1");
  write(ws, "player.gd", "extends Node2D\nvar speed = 100\n");
  write(ws, "art/empty.txt", "");
  write(ws, "art/with space.png", randomBytes(5000));
  store.commit("g1", "v1 files");
  store.tag("g1", "v1");
  write(ws, "player.gd", "extends Node2D\nvar speed = 200\n");
  store.commit("g1", "Faster");

  const snap = store.snapshot("g1", "v1");
  assert.equal(snap.commit, store.resolve("g1", "v1"));
  assert.deepEqual([...snap.files].sort(), store.files("g1", "v1").sort());
  for (const f of snap.files) assert.deepEqual(snap.read(f), store.read("g1", f, "v1"), f);
  assert.match(snap.read("player.gd")!.toString(), /speed = 100/, "the tag's bytes, not main's");
  assert.equal(snap.read("art/empty.txt")!.length, 0);
  assert.equal(snap.read("nope.gd"), undefined);
  assert.equal(snap.read("../etc/passwd"), undefined);
  assert.throws(() => store.snapshot("g1", "v9"), NotFoundError);
});

test("blobs over the batch limit are read one by one, with the same bytes", () => {
  const { store } = newStore();
  store.create("g2", { fromKit: tinyKit() });
  const ws = store.workspace("g2");
  write(ws, "big.bin", randomBytes(3000));
  write(ws, "small.txt", "hi\n");
  store.commit("g2", "files");
  const snap = store.snapshot("g2", "main", { batchMax: 100 });
  assert.deepEqual(snap.read("big.bin"), store.read("g2", "big.bin"));
  assert.equal(snap.stats.single, 1, "the big blob was read on its own");
  assert.equal(snap.read("small.txt")!.toString(), "hi\n");
  assert.equal(snap.stats.single, 1, "the small one came from the batch");
});

test("small blobs are read in several calls when they add up past the per-call limit, all bytes intact", () => {
  const { store } = newStore();
  store.create("g3", { fromKit: tinyKit() });
  const ws = store.workspace("g3");
  for (let i = 0; i < 6; i++) write(ws, `art/f${i}.bin`, randomBytes(400 + i));
  store.commit("g3", "files");
  const snap = store.snapshot("g3", "main", { batchMax: 1000, batchBytes: 1000 });
  for (const f of snap.files) assert.deepEqual(snap.read(f), store.read("g3", f), f);
  assert.ok(snap.stats.batches >= 3, `${snap.stats.batches} calls`);
  assert.equal(snap.stats.single, 0);
});
