/**
 * T-52c acceptance (safety side): 3D models in the publish licence check.
 * A GLB with no record and no metadata is refused as unknown with the fix;
 * one whose own metadata says CC0 passes as "unverified, from file
 * metadata"; malformed GLBs are refused without crashing; the ledger refuses
 * an upload's bytes wherever they sit; embedded pictures get the content check.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { createPublishChecks, FakeSafetyClassifier, FileLedger, licenceReport, MemoryLedger, readModel, relay, type PublishCheckInput } from "../src/index.ts";
import { ledgerPath } from "../src/ledger.ts";
import { png } from "./helpers.ts";

const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

function pad(b: Buffer, fill: number): Buffer {
  const n = (4 - (b.length % 4)) % 4;
  return n ? Buffer.concat([b, Buffer.alloc(n, fill)]) : b;
}

/** A valid GLB 2.0 with the given asset fields and optional pictures in its binary chunk. */
function glb(asset: Record<string, unknown> = {}, o: { images?: Buffer[]; extra?: Record<string, unknown>; name?: string } = {}): Buffer {
  const imgs = o.images ?? [];
  let bin: Buffer = Buffer.alloc(0);
  const views: { buffer: number; byteOffset: number; byteLength: number }[] = [];
  for (const im of imgs) {
    views.push({ buffer: 0, byteOffset: bin.length, byteLength: im.length });
    bin = pad(Buffer.concat([bin, im]), 0);
  }
  const json = {
    asset: { version: "2.0", ...asset },
    scenes: [{ nodes: [0] }],
    nodes: [{ name: o.name ?? "thing" }],
    ...(imgs.length ? { buffers: [{ byteLength: bin.length }], bufferViews: views, images: views.map((_, i) => ({ bufferView: i, mimeType: "image/png" })) } : {}),
    ...o.extra,
  };
  const j = pad(Buffer.from(JSON.stringify(json)), 0x20);
  const chunks = [chunk(j, 0x4e4f534a), ...(bin.length ? [chunk(bin, 0x004e4942)] : [])];
  const body = Buffer.concat(chunks);
  const head = Buffer.alloc(12);
  head.writeUInt32LE(0x46546c67, 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(12 + body.length, 8);
  return Buffer.concat([head, body]);
}
function chunk(b: Buffer, type: number): Buffer {
  const h = Buffer.alloc(8);
  h.writeUInt32LE(b.length, 0);
  h.writeUInt32LE(type, 4);
  return Buffer.concat([h, b]);
}

function game(files: Record<string, string | Buffer>, library?: unknown[]): PublishCheckInput {
  const all: Record<string, string | Buffer> = { ".buildparty/GameSoul.md": "# Crate Run\nPush crates.", ...files };
  if (library) all[".buildparty/assets.json"] = JSON.stringify({ version: 1, assets: [], library });
  return {
    gameId: "crate-run",
    version: "bp-v1",
    title: "Crate Run",
    pitch: "Push crates onto pads.",
    tags: [],
    contentLevel: "everyone",
    files: Object.keys(all),
    read: (p) => (p in all ? Buffer.from(all[p]!) : undefined),
    publisherId: "a_ana",
  };
}
const rep = (g: PublishCheckInput, ledger = new MemoryLedger()) => licenceReport(g.files, g.read, { ledger, known: new Set() });
const checks = (fake: FakeSafetyClassifier, ledger = new MemoryLedger()) => createPublishChecks({ classifier: fake, known: new Set(), ledger });

test("the reader gets copyright, generator, Sketchfab-style extras and the KHR_xmp_json_ld packet", () => {
  const m = readModel(glb({ copyright: "© 2026 Ada Pixel", generator: "Blender glTF exporter", extras: { title: "Lamp", author: "Ada Pixel", license: "CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/)", source: "https://sketchfab.com/3d-models/lamp" } }));
  assert.ok(m.ok);
  assert.deepEqual(m.meta, { copyright: "© 2026 Ada Pixel", generator: "Blender glTF exporter", title: "Lamp", author: "Ada Pixel", license: "CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/)", source: "https://sketchfab.com/3d-models/lamp" });
  const x = readModel(
    glb(
      { extensions: { KHR_xmp_json_ld: { packet: 0 } } },
      { extra: { extensionsUsed: ["KHR_xmp_json_ld"], extensions: { KHR_xmp_json_ld: { packets: [{ "@context": { dc: "http://purl.org/dc/elements/1.1/" }, "dc:title": { "@type": "rdf:Alt", "rdf:_1": { "@language": "en", "@value": "Rock" } }, "dc:creator": { "@list": ["Sam Painter"] }, "dc:rights": { "@type": "rdf:Alt", "rdf:_1": { "@value": "CC0 1.0 Universal" } } }] } } } },
    ),
  );
  assert.ok(x.ok);
  assert.equal(x.meta.title, "Rock");
  assert.equal(x.meta.author, "Sam Painter");
  assert.match(x.meta.license, /CC0 1\.0 Universal/);
  // .gltf JSON reads the same way, and its external files are listed.
  const g = readModel(Buffer.from(JSON.stringify({ asset: { version: "2.0", copyright: "CC0" }, buffers: [{ uri: "rock.bin" }], images: [{ uri: "tex%20a.png" }, { uri: "https://evil.example/x.png" }] })));
  assert.ok(g.ok);
  assert.deepEqual([g.bufferUris, g.imageUris], [["rock.bin"], ["tex a.png"]]);
});

test("a GLB with no metadata and no record is refused as unknown, with the fix text", async () => {
  const g = game({ "models/crate.glb": glb() });
  const fake = new FakeSafetyClassifier([]);
  const r = await checks(fake).run(g);
  assert.equal(r.pass, false);
  assert.equal(r.issues.length, 1, JSON.stringify(r.issues));
  const i = r.issues[0]!;
  assert.equal(i.category, "licence");
  assert.equal(i.field, "models/crate.glb");
  assert.match(i.message, /"models\/crate\.glb" is a 3D model with no licence we can find/);
  assert.match(i.fix, /Swap it for a free library model/);
  assert.match(i.fix, /keep the game private/);
  assert.equal(fake.textCalls.length + fake.imageCalls.length, 0, "no model spend on a refused game");
  // A copyright with no licence words is still unknown (all rights reserved by default).
  assert.equal(rep(game({ "m.glb": glb({ copyright: "© 2026 Some Studio" }) })).issues.at(0)?.kind, "X");
});

test("a GLB whose embedded copyright says CC0, with no record, passes as unverified and is shown as such", async () => {
  const g = game({ "models/rock.glb": glb({ copyright: "CC0 1.0 Universal (public domain), Sam Painter" }) });
  const fake = new FakeSafetyClassifier([]);
  const r = await checks(fake).run(g);
  assert.equal(r.pass, true, JSON.stringify(r.issues));
  assert.deepEqual(r.models?.map((m) => [m.file, m.class, m.spdx, m.from, m.verified]), [["models/rock.glb", "A", "CC0-1.0", "file-metadata", false]]);
  assert.ok(r.notes?.some((n) => /models\/rock\.glb.*unverified, from file metadata/.test(n)), JSON.stringify(r.notes));
  assert.match(relay(r), /All clear[\s\S]*Note: "models\/rock\.glb" is CC0-1\.0: unverified, from file metadata/);
  // Its licence words went to the text check like any other text.
  assert.ok(fake.textCalls.flat().some((t) => t.where === "models/rock.glb"));
});

test("embedded licences: XMP CC0 passes, NC and Mixamo are refused, CC-BY needs its credit listed", () => {
  const xmp = (rights: string) => glb({ extensions: { KHR_xmp_json_ld: { packet: 0 } } }, { extra: { extensions: { KHR_xmp_json_ld: { packets: [{ "dc:rights": rights, "dc:creator": ["Sam Painter"] }] } } } });
  assert.deepEqual(rep(game({ "a.glb": xmp("CC0 1.0") })).issues, []);
  const nc = rep(game({ "a.glb": xmp("CC BY-NC 4.0") })).issues;
  assert.deepEqual(nc.map((i) => i.kind), ["X"]);
  assert.match(nc[0]!.message, /non-commercial/);
  assert.deepEqual(rep(game({ "a.glb": glb({ extras: { license: "Mixamo character" } }) })).issues.map((i) => i.kind), ["C"]);

  const lamp = glb({ extras: { title: "Lamp", author: "Ada Pixel", license: "CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/)", source: "https://sketchfab.com/3d-models/lamp" } });
  const by = rep(game({ "models/lamp.glb": lamp })).issues;
  assert.deepEqual(by.map((i) => i.kind), ["B"]);
  assert.match(by[0]!.message, /unverified, from file metadata/);
  assert.match(by[0]!.fix, /"Lamp" by Ada Pixel, https:\/\/sketchfab\.com\/3d-models\/lamp, CC-BY-4\.0/);
  // With that credit in the asset list (matched by hash), it passes from the manifest.
  const line = { id: "sketchfab/lamp", name: "Lamp", file: "models/lamp.glb", files: ["models/lamp.glb"], licenceClass: "B", spdx: "CC-BY-4.0", author: "Ada Pixel", credit: '"Lamp" by Ada Pixel, https://sketchfab.com/3d-models/lamp, CC-BY-4.0', sha256: sha(lamp), source: "community" };
  const ok = rep(game({ "models/lamp.glb": lamp }, [line]));
  assert.deepEqual(ok.issues, []);
  assert.deepEqual(ok.models.map((m) => [m.from, m.credit]), [["manifest", line.credit]]);
});

test("a malformed GLB (bad header, truncated chunk) is refused without crashing", async () => {
  const good = glb({ copyright: "CC0" }, { images: [png()] });
  const cut = (b: Buffer, n: number) => b.subarray(0, n);
  const wrongVersion = Buffer.from(good);
  wrongVersion.writeUInt32LE(1, 4);
  const hugeJson = Buffer.from(good);
  hugeJson.writeUInt32LE(0xfffffff0, 12);
  const notJsonChunk = Buffer.from(good);
  notJsonChunk.writeUInt32LE(0x12345678, 16);
  const badJson = Buffer.from(good);
  badJson.write("}", 20);
  const truncatedBin = Buffer.from(cut(good, good.length - 8));
  truncatedBin.writeUInt32LE(truncatedBin.length, 8);
  const cases: [string, Buffer][] = [
    ["short header", cut(good, 10)],
    ["length mismatch", cut(good, good.length - 4)],
    ["wrong version", wrongVersion],
    ["huge json chunk", hugeJson],
    ["first chunk not JSON", notJsonChunk],
    ["bad JSON", badJson],
    ["truncated binary chunk", truncatedBin],
    ["random bytes", Buffer.from([1, 2, 3, 0, 9, 9])],
    ["gltf 1.0", Buffer.from(JSON.stringify({ asset: { version: "1.0" } }))],
    ["empty", Buffer.alloc(0)],
    ["version is an object", Buffer.from(JSON.stringify({ asset: { version: { toString: 1 } } }))],
    ["version is a number", Buffer.from(JSON.stringify({ asset: { version: 2 } }))],
  ];
  for (const [what, bytes] of cases) {
    const g = game({ "models/broken.glb": bytes });
    let r: ReturnType<typeof rep> | undefined;
    assert.doesNotThrow(() => (r = rep(g)), what);
    if (!bytes.length) continue; // an empty file has nothing to read: the content check refuses it
    assert.deepEqual(r!.issues.map((i) => [i.field, i.kind]), [["models/broken.glb", "check"]], what);
    assert.match(r!.issues[0]!.message, /can't be read as a 3D model/, what);
    const out = await checks(new FakeSafetyClassifier([])).run(g);
    assert.equal(out.pass, false, what);
  }
});

test("a model's embedded pictures get the content check; one texture shared by many models is checked once", async () => {
  const tex = png();
  const fake = new FakeSafetyClassifier([{ match: /never/, category: "hate" }]);
  const g = game({ "models/a.glb": glb({ copyright: "CC0" }, { images: [tex], name: "a" }), "models/b.glb": glb({ copyright: "CC0" }, { images: [tex], name: "b" }) });
  const r = await checks(fake).run(g);
  assert.equal(r.pass, true, JSON.stringify(r.issues));
  const wheres = fake.imageCalls.flat().map((i) => i.where);
  assert.deepEqual(wheres, ["models/a.glb (image 0)"]);
  // A picture in a model that breaks the policy blocks like any picture.
  const bad = new FakeSafetyClassifier([]);
  bad.images = async (items) => items.map((i) => ({ id: i.id, flags: [{ category: "hate" as const, why: "hate symbol" }], level: "everyone" as const }));
  const r2 = await checks(bad).run(g);
  assert.equal(r2.pass, false);
  assert.equal(r2.issues[0]!.field, "models/a.glb (image 0)");
});

test("the ledger: a recorded upload is refused by hash anywhere; X wins over C; the file survives torn lines", () => {
  const hero = glb({ copyright: "CC0" }, { name: "hero" });
  const ledger = new MemoryLedger([{ sha256: sha(hero), class: "C", why: "an asset a friend uploaded", name: "hero.glb", at: "2026-12-18T00:00:00.000Z" }]);
  // Moved out of assets/uploads, renamed, no line, metadata claims CC0: still C.
  const r = rep(game({ "levels/props/final_thing.glb": hero }), ledger);
  assert.deepEqual(r.issues.map((i) => [i.field, i.kind]), [["levels/props/final_thing.glb", "C"]]);
  assert.match(r.issues[0]!.message, /same file as an asset a friend uploaded \("hero\.glb"\), so it is private only/);
  assert.match(r.issues[0]!.fix, /keep the game private/);
  // Also a PNG or any other file type.
  const pic = png();
  ledger.record({ sha256: sha(pic), class: "X", why: "a refused asset", name: "x.png", at: "now" });
  ledger.record({ sha256: sha(pic), class: "C", why: "an asset a friend uploaded", name: "x.png", at: "now" });
  assert.deepEqual(rep(game({ "art/y.png": pic }), ledger).issues.map((i) => i.kind), ["X"]);

  const dir = mkdtempSync(join(tmpdir(), "bp-ledger-"));
  const path = join(dir, "l.jsonl");
  const f = new FileLedger(path);
  f.record({ sha256: sha(hero), class: "C", why: "an asset a friend uploaded", name: "hero.glb", at: "t" });
  appendFileSync(path, '{"sha256": "torn');
  assert.equal(new FileLedger(path).lookup(sha(hero))?.class, "C");
  writeFileSync(join(dir, "other.jsonl"), "not json\n");
  assert.equal(new FileLedger(join(dir, "other.jsonl")).lookup(sha(hero)), undefined);
  assert.throws(() => f.record({ sha256: "nope", class: "C", why: "", name: "", at: "" }));
  // Under node --test each process gets its own ledger file unless BP_LICENCE_LEDGER says otherwise.
  assert.match(ledgerPath({ NODE_TEST_CONTEXT: "child" }), /bp-licence-ledger-test-\d+\.jsonl$/);
  assert.equal(ledgerPath({ BP_LICENCE_LEDGER: "/x/y.jsonl" }), "/x/y.jsonl");
  assert.match(ledgerPath({}), /data[\\/]licence-ledger\.jsonl$/);
});

test("sidecars: hash must match; a copied sidecar is ignored and reported; a valid one covers a moved library file", () => {
  const crate = glb({}, { name: "crate" });
  const paid = glb({}, { name: "paid" });
  const sc = (file: string, bytes: Buffer, o: Record<string, unknown> = {}) => JSON.stringify({ version: 1, file, sha256: sha(bytes), class: "A", spdx: "CC0-1.0", id: "kenney/mini-dungeon/crate", source: "kenney", sourceUrl: "https://kenney.nl/assets/mini-dungeon", author: "Kenney", credit: '"crate" by Kenney, CC0-1.0', ...o });
  // Valid sidecar, no manifest line, outside the library folder: passes, verified.
  const ok = rep(game({ "models/crate.glb": crate, "models/crate.glb.licence.json": sc("models/crate.glb", crate) }));
  assert.deepEqual(ok.issues, []);
  assert.deepEqual(ok.models.map((m) => [m.from, m.verified]), [["sidecar", true]]);
  // In the library folder with its line gone: the sidecar still accounts for it (and its .import).
  const lib = "assets/library/kenney/mini-dungeon/crate.glb";
  assert.deepEqual(rep(game({ [lib]: crate, [`${lib}.import`]: "[remap]\n", [`${lib}.licence.json`]: sc(lib, crate) }, [])).issues, []);
  // The CC0 sidecar copied next to a paid model: ignored, reported, and the model is unknown.
  const copied = rep(game({ "models/paid.glb": paid, "models/paid.glb.licence.json": sc("models/crate.glb", crate) }));
  assert.deepEqual(copied.issues.map((i) => [i.field, i.kind]), [["models/paid.glb", "X"]]);
  assert.ok(copied.notes.some((n) => /models\/paid\.glb\.licence\.json.*doesn't match.*ignored/.test(n)), JSON.stringify(copied.notes));
  // A sidecar that says C, or whose licence doesn't fit its class, refuses.
  assert.deepEqual(rep(game({ "m.glb": crate, "m.glb.licence.json": sc("m.glb", crate, { class: "C", spdx: "LicenseRef-Fab-Standard" }) })).issues.map((i) => i.kind), ["C"]);
  assert.deepEqual(rep(game({ "m.glb": crate, "m.glb.licence.json": sc("m.glb", crate, { spdx: "CC-BY-NC-4.0" }) })).issues.map((i) => i.kind), ["X"]);
  // A CC-BY sidecar whose credit isn't in the asset list can't show its credit: refused until it is.
  const by = rep(game({ "m.glb": crate, "m.glb.licence.json": sc("m.glb", crate, { class: "B", spdx: "CC-BY-4.0", author: "Ada", credit: '"crate" by Ada, CC-BY-4.0' }) }));
  assert.deepEqual(by.issues.map((i) => i.kind), ["B"]);
  // A broken sidecar is ignored and reported too.
  const broken = rep(game({ "m.glb": crate, "m.glb.licence.json": "{" }));
  assert.ok(broken.notes.some((n) => /can't be read/.test(n)));
});

test("a .gltf with its .bin passes when its licence is known; the .bin is not 'unreadable'", async () => {
  const bin = Buffer.from([0, 1, 2, 3, 4, 5, 6, 7]);
  const gltf = Buffer.from(JSON.stringify({ asset: { version: "2.0", copyright: "CC0 1.0" }, buffers: [{ uri: "slime.bin", byteLength: 8 }] }));
  const r = await checks(new FakeSafetyClassifier([])).run(game({ "models/slime.gltf": gltf, "models/slime.bin": bin }));
  assert.equal(r.pass, true, JSON.stringify(r.issues));
  assert.deepEqual(r.models?.[0]?.parts, ["models/slime.bin"]);
  // A .bin nobody loads is still an unreadable binary.
  const r2 = await checks(new FakeSafetyClassifier([])).run(game({ "models/slime.gltf": gltf, "models/slime.bin": bin, "models/other.bin": bin }));
  assert.equal(r2.pass, false);
  assert.deepEqual(r2.issues.map((i) => i.field), ["models/other.bin"]);
});

test("review round 1: a glTF can't hide other files from the content check through its uris", async () => {
  const flag = () => new FakeSafetyClassifier([{ match: /SECRET-HATE/, category: "hate" }]);
  // A buffer uri pointing at a script: the script is still text-checked.
  const viaBuffer = game({ "models/a.gltf": JSON.stringify({ asset: { version: "2.0", copyright: "CC0 1.0" }, buffers: [{ uri: "../scripts/main.gd", byteLength: 4 }] }), "scripts/main.gd": 'extends Node\nvar s = "SECRET-HATE"\n' });
  const r1 = await checks(flag()).run(viaBuffer);
  assert.equal(r1.pass, false, "the script was read");
  assert.equal(r1.issues[0]!.field, "scripts/main.gd");
  // An image uri pointing at a picture: the picture is still vision-checked.
  const fake = new FakeSafetyClassifier([]);
  const viaImage = game({ "models/a.gltf": JSON.stringify({ asset: { version: "2.0", copyright: "CC0 1.0" }, images: [{ uri: "../art/bad.png" }] }), "art/bad.png": png("bad") });
  const r2 = await checks(fake).run(viaImage);
  assert.equal(r2.pass, true);
  assert.deepEqual(fake.imageCalls.flat().map((i) => i.where), ["art/bad.png"]);
});

test("review round 1: pictures in every glTF layout reach the vision check", async () => {
  const pic = png("tex");
  const b64 = `data:image/png;base64,${pic.toString("base64")}`;
  const view = { buffer: 0, byteOffset: 0, byteLength: pic.length };
  const cases: [string, Record<string, string | Buffer>][] = [
    ["external texture file", { "m/a.gltf": JSON.stringify({ asset: { version: "2.0", copyright: "CC0" }, images: [{ uri: "tex.png" }] }), "m/tex.png": pic }],
    ["bufferView of an external .bin", { "m/a.gltf": JSON.stringify({ asset: { version: "2.0", copyright: "CC0" }, buffers: [{ uri: "a.bin", byteLength: pic.length }], bufferViews: [view], images: [{ bufferView: 0, mimeType: "image/png" }] }), "m/a.bin": pic }],
    ["bufferView of a data: buffer", { "m/a.gltf": JSON.stringify({ asset: { version: "2.0", copyright: "CC0" }, buffers: [{ uri: `data:application/octet-stream;base64,${pic.toString("base64")}`, byteLength: pic.length }], bufferViews: [view], images: [{ bufferView: 0, mimeType: "image/png" }] }) }],
    ["data: image in a .gltf", { "m/a.gltf": JSON.stringify({ asset: { version: "2.0", copyright: "CC0" }, images: [{ uri: b64 }] }) }],
    ["data: image in a GLB", { "m/a.glb": glb({ copyright: "CC0" }, { extra: { images: [{ uri: b64 }] } }) }],
  ];
  for (const [what, files] of cases) {
    const fake = new FakeSafetyClassifier([]);
    const r = await checks(fake).run(game(files));
    assert.equal(r.pass, true, `${what}: ${JSON.stringify(r.issues)}`);
    assert.equal(fake.imageCalls.flat().length, 1, what);
    assert.ok(fake.imageCalls.flat()[0]!.bytes.equals(pic), what);
  }
  // A picture the model points at that can't be found is refused, not skipped.
  const missing = await checks(new FakeSafetyClassifier([])).run(game({ "m/a.gltf": JSON.stringify({ asset: { version: "2.0", copyright: "CC0" }, buffers: [{ uri: "gone.bin" }], bufferViews: [view], images: [{ bufferView: 0 }] }) }));
  assert.equal(missing.pass, false);
  assert.match(missing.issues[0]!.field, /m\/a\.gltf \(image 0\)/);
});

test("review round 1: an upload renamed to a metadata name is still refused by hash", async () => {
  const pic = png("upload");
  const ledger = new MemoryLedger([{ sha256: sha(pic), class: "C", why: "an asset a friend uploaded", name: "k.png", at: "t" }]);
  for (const f of ["art/k.png.import", "art/k.png.licence.json", ".buildparty/k.png", ".buildparty/assets.json.bak"]) {
    const g = game({ [f]: pic });
    assert.deepEqual(rep(g, ledger).issues.map((i) => [i.field, i.kind]), [[f, "C"]], f);
    assert.equal((await checks(new FakeSafetyClassifier([]), ledger).run(g)).pass, false, f);
  }
});

test("review round 2: only a .bin never used as a picture skips the check; .tga, .res and KTX2 parts stay unreadable", async () => {
  const gl = (o: Record<string, unknown>) => JSON.stringify({ asset: { version: "2.0", copyright: "CC0 1.0 Universal" }, ...o });
  const tga = Buffer.concat([Buffer.from([0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 1, 0, 24, 0]), Buffer.from([0, 0, 255])]);
  const res = Buffer.concat([Buffer.from("RSRC"), Buffer.alloc(8), Buffer.from("Label bad text"), Buffer.alloc(4)]);
  const ktx2 = Buffer.concat([Buffer.from([0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(16)]);
  const cases: [string, Record<string, string | Buffer>, string][] = [
    ["TGA as a buffer", { "m/a.gltf": gl({ buffers: [{ uri: "evil.tga" }] }), "m/evil.tga": tga }, "m/evil.tga"],
    ["binary resource as a buffer", { "m/a.gltf": gl({ buffers: [{ uri: "evil.res" }] }), "m/evil.res": res }, "m/evil.res"],
    ["KTX2 .bin loaded as a picture", { "m/a.gltf": gl({ buffers: [{ uri: "t.bin" }], images: [{ uri: "t.bin", mimeType: "image/ktx2" }] }), "m/t.bin": ktx2 }, "m/t.bin"],
  ];
  for (const [what, files, field] of cases) {
    const r = await checks(new FakeSafetyClassifier([])).run(game(files));
    assert.equal(r.pass, false, what);
    assert.ok(r.issues.some((i) => i.field === field), `${what}: ${JSON.stringify(r.issues)}`);
  }
  // A .bin another model loads as a picture (same folder, another folder, other case) is not a part either.
  const k = { "m/a.gltf": gl({ buffers: [{ uri: "t.bin" }] }), "m/t.bin": ktx2 };
  for (const [what, extra] of [
    ["same folder", { "m/b.gltf": gl({ images: [{ uri: "t.bin" }] }) }],
    ["other folder", { "n/b.gltf": gl({ images: [{ uri: "../m/t.bin" }] }) }],
    ["other case", { "m/b.gltf": gl({ images: [{ uri: "T.BIN" }] }) }],
    ["backslash", { "b.gltf": gl({ images: [{ uri: "m\\t.bin" }] }) }],
  ] as const) {
    const r = await checks(new FakeSafetyClassifier([])).run(game({ ...k, ...extra }));
    assert.equal(r.pass, false, what);
    assert.ok(r.issues.some((i) => i.field === "m/t.bin"), `${what}: ${JSON.stringify(r.issues)}`);
  }
  // "+" for a space in a picture uri.
  const plus = await checks(new FakeSafetyClassifier([])).run(game({ "m/a.gltf": gl({ buffers: [{ uri: "t%20x.bin" }] }), "m/t x.bin": ktx2, "m/b.gltf": gl({ images: [{ uri: "t+x.bin" }] }) }));
  assert.ok(plus.issues.some((i) => i.field === "m/t x.bin"), JSON.stringify(plus.issues));
  // A malformed "%" escape in any picture uri: no .bin is skipped.
  for (const [buf, pic] of [["M1.bin", "%M1.bin"], ["t.bin", "t.bin%ZZ"], ["t.bin", "t.bin?x=1"], ["t.bin", "t.bin#a"], ["t.bin", "t.bin."], ["t.bin", "t.bin "]]) {
    const r = await checks(new FakeSafetyClassifier([])).run(game({ "m/a.gltf": gl({ buffers: [{ uri: buf }], images: [{ uri: pic, mimeType: "image/ktx2" }] }), [`m/${buf}`]: ktx2 }));
    assert.ok(r.issues.some((i) => i.field === `m/${buf}`), `${pic}: ${JSON.stringify(r.issues)}`);
  }
  // A real mesh buffer still passes.
  const ok = await checks(new FakeSafetyClassifier([])).run(game({ "m/a.gltf": gl({ buffers: [{ uri: "a.bin" }] }), "m/a.bin": Buffer.from([0, 1, 2, 3]) }));
  assert.equal(ok.pass, true, JSON.stringify(ok.issues));
});
