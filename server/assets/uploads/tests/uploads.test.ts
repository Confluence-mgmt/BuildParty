/**
 * T-52b acceptance: bring your own assets. A GLB, PNG or OGG a friend owns
 * is stored as class C with its .import file and manifest line; then the
 * licence check refuses publishing. Types come from the bytes, sizes are
 * capped per type and per game, and nothing is overwritten.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { GAME_UPLOAD_LIMITS, PRIVATE_NOTICE, safeName, sniff, storeUpload, UPLOAD_LIMITS, UploadError, uploadsOf } from "../index.ts";
import { readManifest } from "../../src/manifest.ts";
import { credits } from "../../tools/credits.ts";
import { licenceIssues } from "../../../safety/src/licence.ts";

export function pngBytes(seed = 0, size = 64): Buffer {
  const b = Buffer.alloc(Math.max(size, 33));
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]).copy(b, 0);
  b.write("IHDR", 12, "latin1");
  b.writeUInt32BE(seed, 28);
  return b;
}
export function glbBytes(size = 64): Buffer {
  const b = Buffer.alloc(size);
  b.write("glTF", 0, "latin1");
  b.writeUInt32LE(2, 4);
  b.writeUInt32LE(size, 8);
  return b;
}
export function oggBytes(size = 64): Buffer {
  const b = Buffer.alloc(size);
  b.write("OggS", 0, "latin1");
  b.write("\x01vorbis", 28, "latin1");
  return b;
}

const game = () => mkdtempSync(join(tmpdir(), "bp-uploads-"));

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

test("a GLB, PNG and OGG upload are imported as class C with .import files, and then publishing is refused", () => {
  const dir = game();
  const at = () => new Date("2026-12-17T23:00:00Z");
  const knight = storeUpload({ gameDir: dir, name: "Knight (Mixamo).GLB", bytes: glbBytes(), by: "Ana", owned: true, now: at });
  const tile = storeUpload({ gameDir: dir, name: "C:\\art\\floor tile.png", bytes: pngBytes(), by: "Ben", owned: true, now: at });
  const song = storeUpload({ gameDir: dir, name: "../../boss song.ogg", bytes: oggBytes(), by: "Cy", owned: true, now: at });
  assert.equal(knight.notice, PRIVATE_NOTICE);
  assert.deepEqual([knight, tile, song].map((r) => r.record.file), ["assets/uploads/knight-mixamo.glb", "assets/uploads/floor-tile.png", "assets/uploads/boss-song.ogg"]);
  for (const r of [knight, tile, song]) {
    assert.equal(r.record.licenceClass, "C");
    assert.equal(r.record.spdx, "LicenseRef-User-Upload");
    assert.equal(r.record.source, "upload");
    assert.ok(existsSync(join(dir, r.record.file)));
    assert.match(readFileSync(join(dir, `${r.record.file}.import`), "utf8"), /\[remap\]/);
  }
  assert.match(readFileSync(join(dir, "assets/uploads/knight-mixamo.glb.import"), "utf8"), /importer="scene"/);
  assert.match(readFileSync(join(dir, "assets/uploads/boss-song.ogg.import"), "utf8"), /oggvorbisstr/);
  assert.equal(knight.record.credit, '"knight-mixamo.glb", uploaded by Ana (private only)');
  assert.equal(readManifest(dir).library?.length, 3);
  assert.deepEqual(credits(dir).required, [], "uploads are never required credits");
  const state = uploadsOf(dir);
  assert.equal(state.privateOnly, true);
  assert.equal(state.notice, PRIVATE_NOTICE);
  assert.equal(state.uploads.length, 3);

  // Then publishing is refused, by name, with the fix.
  const files = walk(dir).map((f) => relative(dir, f).split("\\").join("/"));
  const issues = licenceIssues(files, (p) => (files.includes(p) ? readFileSync(join(dir, p)) : undefined));
  assert.deepEqual(issues.map((i) => [i.field, i.kind]), [
    ["assets/uploads/knight-mixamo.glb", "C"],
    ["assets/uploads/floor-tile.png", "C"],
    ["assets/uploads/boss-song.ogg", "C"],
  ]);
  assert.match(issues[0]!.message, /"knight-mixamo\.glb" is an asset a friend uploaded \(licence LicenseRef-User-Upload\), so it is private only/);
  assert.match(issues[0]!.fix, /keep the game private/);
});

test("the type comes from the bytes; wrong types, too big, not owned and bad names are refused in plain words", () => {
  const dir = game();
  const refuse = (o: Partial<Parameters<typeof storeUpload>[0]>, code: string, words: RegExp) =>
    assert.throws(
      () => storeUpload({ gameDir: dir, name: "x.png", bytes: pngBytes(), by: "Ana", owned: true, ...o }),
      (e: unknown) => e instanceof UploadError && e.code === code && words.test(e.message),
    );
  refuse({ bytes: Buffer.from("<html>not a picture</html>".padEnd(64)) }, "bad-type", /isn't a GLB model, a PNG picture or an OGG sound/);
  refuse({ name: "evil.png", bytes: Buffer.from("#!/bin/sh\nrm -rf /\n".padEnd(64)) }, "bad-type", /isn't a GLB/);
  // A GLB whose length field lies is not a GLB.
  const lying = glbBytes(64);
  lying.writeUInt32LE(9999, 8);
  refuse({ bytes: lying }, "bad-type", /isn't a GLB/);
  refuse({ bytes: pngBytes(0, UPLOAD_LIMITS.png + 1) }, "too-big", /the most is 8 MB/);
  refuse({ owned: false }, "not-owned", /assets you own or have a licence for/);
  refuse({ name: "....png" }, "bad-name", /letters or numbers/);
  assert.equal(readManifest(dir).library, undefined, "nothing was written");
  assert.equal(existsSync(join(dir, "assets")), false);

  // A .png name on GLB bytes is stored as what it is.
  assert.equal(sniff(glbBytes()), "glb");
  assert.equal(storeUpload({ gameDir: dir, name: "hero.png", bytes: glbBytes(), by: "Ana", owned: true }).record.file, "assets/uploads/hero.glb");
  assert.equal(safeName("Ünïcode Hero!!.png"), "unicode-hero");
});

test("the same bytes are reused, another file with the same name gets a new name, and the game's upload space is capped", () => {
  const dir = game();
  const a = storeUpload({ gameDir: dir, name: "tile.png", bytes: pngBytes(1), by: "Ana", owned: true });
  const again = storeUpload({ gameDir: dir, name: "tile copy.png", bytes: pngBytes(1), by: "Ben", owned: true });
  assert.equal(again.reused, true);
  assert.equal(again.record.file, a.record.file);
  const other = storeUpload({ gameDir: dir, name: "tile.png", bytes: pngBytes(2), by: "Ben", owned: true });
  assert.equal(other.record.file, "assets/uploads/tile-2.png");
  assert.equal(readFileSync(join(dir, a.record.file)).readUInt32BE(28), 1, "the first tile was not overwritten");

  for (let n = 3; n <= GAME_UPLOAD_LIMITS.files; n++) storeUpload({ gameDir: dir, name: `t${n}.png`, bytes: pngBytes(n), by: "Ana", owned: true });
  assert.throws(
    () => storeUpload({ gameDir: dir, name: "one-more.png", bytes: pngBytes(999), by: "Ana", owned: true }),
    (e: unknown) => e instanceof UploadError && e.code === "game-full" && /already has 40 uploads/.test(e.message),
  );
});

test("review fixes: Opus-in-Ogg refused, symlinked uploads folder refused, unlisted upload files count for caps and privateOnly", () => {
  const opus = Buffer.alloc(64);
  opus.write("OggS", 0, "latin1");
  opus.write("OpusHead", 28, "latin1");
  assert.equal(sniff(opus), undefined, "only Ogg Vorbis");

  const dir = game();
  const outside = mkdtempSync(join(tmpdir(), "bp-outside-"));
  mkdirSync(join(dir, "assets"), { recursive: true });
  symlinkSync(outside, join(dir, "assets", "uploads"));
  assert.throws(() => storeUpload({ gameDir: dir, name: "x.png", bytes: pngBytes(), by: "Ana", owned: true }), (e: unknown) => e instanceof UploadError && /is a link/.test(e.message));
  assert.deepEqual(readdirSync(outside), [], "nothing written outside the game");

  const d2 = game();
  const r = storeUpload({ gameDir: d2, name: "a.png", bytes: pngBytes(1), by: "Ana", owned: true });
  // The manifest line is lost (a race, or a worker): the file still makes the game private only.
  writeFileSync(join(d2, ".buildparty/assets.json"), JSON.stringify({ version: 1, assets: [], library: [] }));
  assert.equal(uploadsOf(d2).privateOnly, true);
  assert.ok(existsSync(join(d2, r.record.file)));
  for (let n = 2; n <= GAME_UPLOAD_LIMITS.files; n++) writeFileSync(join(d2, `assets/uploads/u${n}.png`), pngBytes(n));
  unlinkSync(join(d2, "assets/uploads/a.png.import"));
  assert.throws(
    () => storeUpload({ gameDir: d2, name: "more.png", bytes: pngBytes(999), by: "Ana", owned: true }),
    (e: unknown) => e instanceof UploadError && e.code === "game-full",
    "unlisted files count toward the cap",
  );
});
