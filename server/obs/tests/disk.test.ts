/** T-39: disk use for the health page: folder sizes, missing folders, the walk cap, the cache. */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { DiskWatch, folderUse, volumeUse } from "../src/disk.ts";

test("folder sizes add up files in nested folders; a missing folder says so", async () => {
  const root = mkdtempSync(join(tmpdir(), "bp-obs-disk-"));
  mkdirSync(join(root, "a", "b"), { recursive: true });
  writeFileSync(join(root, "a", "one"), "x".repeat(100));
  writeFileSync(join(root, "a", "b", "two"), "y".repeat(50));
  const u = await folderUse("games", root);
  assert.equal(u.bytes, 150);
  assert.equal(u.files, 2);
  assert.equal(u.partial, false);
  assert.equal((await folderUse("none", join(root, "nope"))).missing, true);
  assert.equal((await folderUse("file", join(root, "a", "one"))).bytes, 100);
  const capped = await folderUse("games", root, 2);
  assert.equal(capped.partial, true);
  const v = await volumeUse(root);
  assert.ok(v && v.totalBytes > 0 && v.freeBytes >= 0 && v.usedRatio >= 0 && v.usedRatio <= 1);
});

test("the report is cached for its ttl", async () => {
  const root = mkdtempSync(join(tmpdir(), "bp-obs-disk-"));
  writeFileSync(join(root, "f"), "1234");
  let now = 0;
  const w = new DiskWatch({ volume: root, folders: [{ name: "data", paths: [root, join(root, "missing")] }], ttlMs: 1000, now: () => now });
  const a = await w.report();
  assert.equal(a.folders[0].bytes, 4);
  assert.equal(a.folders[0].missing, false);
  writeFileSync(join(root, "g"), "12");
  assert.equal((await w.report()).folders[0].bytes, 4, "cached");
  now = 2000;
  assert.equal((await w.report()).folders[0].bytes, 6, "fresh after the ttl");
});
