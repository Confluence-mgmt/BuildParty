/**
 * T-26f acceptance, no Godot: which 3D models may go into a live party world.
 *
 * - a CC0 library .glb (T-52 catalog fixture, sidecar bound by sha256) is allowed;
 * - malformed GLBs (bad magic, a chunk length past the end, JSON that isn't
 *   JSON, 100k nodes) are refused by the pre-check and never reach Godot;
 * - a laundered class C upload (renamed, moved, sidecar and manifest line
 *   gone) is refused in a public world by its hash, allowed in a private one;
 * - a .gltf loading an http uri or ../ outside its folder is refused;
 * - unknown and class X models, orphan .bin files, oversized models and
 *   pictures, and .import files that run code are refused.
 *
 * The import check's sandboxed run is in tests/godot/world-models.test.ts.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { defaultLedger } from "../../safety/src/ledger.ts";
import { sidecarJson, type LicenceSidecar } from "../../assets/catalog/sidecar.ts";
import { checkPartyProject, importRunsCode } from "../src/godot-env.ts";
import { importCheckModels, MODEL_IMPORT, pinModelImports, pictureSize, precheckModel, worldModelLimits, worldModels } from "../src/world-models.ts";

const PACKS = fileURLToPath(new URL("../../assets/catalog/fixtures/packs/", import.meta.url));
const BARREL = join(PACKS, "kenney/mini-dungeon/Models/GLB format/barrel.glb");
const SLIME = join(PACKS, "quaternius/monsters-mini/glTF");
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

const dirs: string[] = [];
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

/** A party game folder with these files (Buffers or text). */
function game(files: Record<string, string | Buffer> = {}): string {
  const d = mkdtempSync(join(tmpdir(), "bp-t26f-"));
  dirs.push(d);
  writeFileSync(join(d, "project.godot"), 'config_version=5\n\n[application]\n\nconfig/name="crate run"\n');
  for (const [f, body] of Object.entries(files)) put(d, f, body);
  return d;
}
function put(d: string, f: string, body: string | Buffer): void {
  mkdirSync(dirname(join(d, f)), { recursive: true });
  writeFileSync(join(d, f), body);
}

/** A sidecar like the T-52 catalog import writes. */
function sidecar(d: string, file: string, o: Partial<LicenceSidecar> = {}): void {
  const sc: LicenceSidecar = {
    version: 1,
    file,
    sha256: sha(readFileSync(join(d, file))),
    class: "A",
    spdx: "CC0-1.0",
    id: "kenney/mini-dungeon/barrel",
    source: "kenney",
    sourceUrl: "https://kenney.nl/assets/mini-dungeon",
    author: "Kenney",
    credit: "Mini Dungeon by Kenney (CC0)",
    ...o,
  };
  put(d, `${file}.licence.json`, sidecarJson(sc));
}

/** A library CC0 barrel with its sidecar, at assets/library/kenney/mini-dungeon/barrel.glb. */
function libraryGame(extra: Record<string, string | Buffer> = {}): string {
  const d = game(extra);
  put(d, "assets/library/kenney/mini-dungeon/barrel.glb", readFileSync(BARREL));
  sidecar(d, "assets/library/kenney/mini-dungeon/barrel.glb");
  return d;
}

/** A GLB from JSON and a binary chunk. */
function glb(json: unknown, bin?: Buffer, o: { magic?: string; jsonText?: string; jsonLen?: number } = {}): Buffer {
  let j = Buffer.from(o.jsonText ?? JSON.stringify(json));
  if (j.length % 4) j = Buffer.concat([j, Buffer.alloc(4 - (j.length % 4), 0x20)]);
  const parts: Buffer[] = [Buffer.alloc(8), j];
  parts[0]!.writeUInt32LE(o.jsonLen ?? j.length, 0);
  parts[0]!.write("JSON", 4, "latin1");
  if (bin) {
    let b = bin;
    if (b.length % 4) b = Buffer.concat([b, Buffer.alloc(4 - (b.length % 4))]);
    const h = Buffer.alloc(8);
    h.writeUInt32LE(b.length, 0);
    h.write("BIN\0", 4, "latin1");
    parts.push(h, b);
  }
  const body = Buffer.concat(parts);
  const header = Buffer.alloc(12);
  header.write(o.magic ?? "glTF", 0, "latin1");
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + body.length, 8);
  return Buffer.concat([header, body]);
}

/** A PNG header claiming w x h (enough for the size check). */
function png(w: number, h: number): Buffer {
  const b = Buffer.alloc(33);
  b.writeUInt32BE(0x89504e47, 0);
  b.writeUInt32BE(0x0d0a1a0a, 4);
  b.writeUInt32BE(13, 8);
  b.write("IHDR", 12, "latin1");
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return b;
}

const refusedFor = (d: string, file: string, o = {}) => {
  const r = checkPartyProject(d, o);
  assert.equal(r.ok, false, `${file} should be refused`);
  if (r.ok) throw new Error("unreachable");
  assert.ok(r.files.includes(file), `${file} named: ${r.files.join(", ")}`);
  return r;
};

describe("T-26f: models allowed into a world", () => {
  test("a CC0 library .glb with its sidecar is allowed in private and public worlds", () => {
    const d = libraryGame({ "main.tscn": '[gd_scene format=3]\n[node name="M" type="Node3D"]\n' });
    assert.deepEqual(checkPartyProject(d), { ok: true });
    assert.deepEqual(checkPartyProject(d, { world: "public" }), { ok: true });
    const r = worldModels(d);
    assert.deepEqual(r.models.map((m) => [m.file, m.licence]), [["assets/library/kenney/mini-dungeon/barrel.glb", "sidecar"]]);
  });

  test("a .gltf with its own .bin (sidecar dependency) is allowed; the .bin goes with it", () => {
    const d = game();
    put(d, "assets/library/quaternius/monsters-mini/Slime.gltf", readFileSync(join(SLIME, "Slime.gltf")));
    put(d, "assets/library/quaternius/monsters-mini/Slime.bin", readFileSync(join(SLIME, "Slime.bin")));
    const bin = "assets/library/quaternius/monsters-mini/Slime.bin";
    sidecar(d, "assets/library/quaternius/monsters-mini/Slime.gltf", { id: "quaternius/monsters-mini/slime", source: "quaternius", dependencies: [{ file: bin, sha256: sha(readFileSync(join(d, bin))) }] });
    assert.deepEqual(checkPartyProject(d, { world: "public" }), { ok: true });
    assert.deepEqual([...worldModels(d).allowed].sort(), ["assets/library/quaternius/monsters-mini/Slime.bin", "assets/library/quaternius/monsters-mini/Slime.gltf"]);
  });

  test("Godot's own scene .import (empty import script, no subresources) is allowed; one that names code is not", () => {
    const imp = '[remap]\nimporter="scene"\n[params]\nnodes/root_script=null\nimport_script/path=""\nmaterials/extract_path=""\n_subresources={}\n';
    assert.equal(importRunsCode(imp), false);
    const d = libraryGame({ "assets/library/kenney/mini-dungeon/barrel.glb.import": imp });
    assert.deepEqual(checkPartyProject(d), { ok: true });
    for (const bad of ['import_script/path="res://post.gd"', 'nodes/root_script=ExtResource("1")', '_subresources={"meshes": {"m": {"save_to_file/enabled": true, "save_to_file/path": "res://x.res"}}}', 'materials/extract_path="res://m"']) {
      assert.equal(importRunsCode(`${imp}${bad}\n`), true, bad);
    }
    // Fonts' own script_support line is still refused (T-26b rule, unchanged).
    assert.equal(importRunsCode('[params]\nscript_support={}\n'), true);
  });
});

describe("T-26f: malformed models stop at the pre-check and never reach Godot", () => {
  const cases: [string, Buffer][] = [
    ["bad magic number", glb({ asset: { version: "2.0" } }, undefined, { magic: "glTX" })],
    ["chunk length past the end", glb({ asset: { version: "2.0" } }, undefined, { jsonLen: 4096 })],
    ["JSON that isn't JSON", glb(undefined, undefined, { jsonText: '{"asset": {"version": "2.0"' })],
    ["100k nodes", glb({ asset: { version: "2.0" }, nodes: Array.from({ length: 100_000 }, () => ({})) })],
    ["an accessor past its buffer", glb({ asset: { version: "2.0" }, buffers: [{ byteLength: 12 }], bufferViews: [{ buffer: 0, byteLength: 12 }], accessors: [{ bufferView: 0, componentType: 5126, count: 1000, type: "VEC3" }], meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }] }, Buffer.alloc(12))],
    ["a node tree that loops", glb({ asset: { version: "2.0" }, nodes: [{ children: [1] }, { children: [0] }] })],
  ];
  for (const [what, bytes] of cases) {
    test(what, async () => {
      const d = game();
      put(d, "assets/library/kenney/mini-dungeon/bad.glb", bytes);
      sidecar(d, "assets/library/kenney/mini-dungeon/bad.glb");
      const r = refusedFor(d, "assets/library/kenney/mini-dungeon/bad.glb");
      assert.match(r.reason, /looks damaged|too big/);
      assert.match(r.reason, /bad\.glb/);
      // The import check never starts Godot for it: a missing binary would throw if it were run.
      const ic = await importCheckModels("/nonexistent/godot", d);
      assert.equal(ic.ok, false);
      assert.deepEqual(ic.checked, []);
    });
  }

  test("limits: vertices, nodes, picture size, size per model and per world", () => {
    const d = libraryGame();
    const f = "assets/library/kenney/mini-dungeon/barrel.glb";
    const files = new Set([f]);
    assert.equal(precheckModel(d, f, files).ok, true);
    const lim = worldModelLimits();
    assert.match((precheckModel(d, f, files, { ...lim, vertices: 7 }) as { message: string }).message, /8 vertices/);
    assert.match((precheckModel(d, f, files, { ...lim, nodes: 0 }) as { message: string }).message, /1 nodes/);
    assert.match((precheckModel(d, f, files, { ...lim, modelBytes: 100 }) as { message: string }).message, /too big/);
    const big = png(8192, 8192);
    put(d, "assets/library/kenney/mini-dungeon/huge.glb", glb({ asset: { version: "2.0" }, buffers: [{ byteLength: big.length }], bufferViews: [{ buffer: 0, byteLength: big.length }], images: [{ bufferView: 0, mimeType: "image/png" }] }, big));
    sidecar(d, "assets/library/kenney/mini-dungeon/huge.glb");
    assert.match(refusedFor(d, "assets/library/kenney/mini-dungeon/huge.glb").reason, /8192x8192 \(the most is 4096x4096\)/);
    // The world cap: the barrel alone fits, a second copy does not.
    const w = libraryGame();
    put(w, "assets/library/kenney/mini-dungeon/barrel2.glb", readFileSync(BARREL));
    sidecar(w, "assets/library/kenney/mini-dungeon/barrel2.glb");
    const r = worldModels(w, undefined, { limits: { ...lim, worldBytes: 1000 } });
    assert.equal(r.models.length, 1);
    assert.match(r.issues[0]!.message, /past 0\.0 MB|past/);
  });

  test("review round 1: accessors with no data, sparse views, morph targets and picture totals are capped before Godot", async () => {
    const slime = () => JSON.parse(readFileSync(join(SLIME, "Slime.gltf"), "utf8")) as Record<string, any>;
    const variants: [string, (j: Record<string, any>) => void, RegExp][] = [
      ["a 300M-item TANGENT with no data", (j) => {
        j.accessors.push({ componentType: 5126, count: 300_000_000, type: "VEC4" });
        j.meshes[0].primitives[0].attributes.TANGENT = j.accessors.length - 1;
      }, /decode to more than|no data/],
      ["sparse indices in a missing view", (j) => {
        j.accessors.push({ componentType: 5126, count: 8, type: "VEC3", sparse: { count: 1, indices: { bufferView: 99999, componentType: 5123 }, values: { bufferView: 99999 } } });
      }, /bad sparse/],
      ["morph targets past the vertex limit", (j) => {
        j.meshes[0].primitives[0].targets = [{ POSITION: 0 }, { POSITION: 0 }];
      }, /vertices/],
      ["an animation with a missing accessor", (j) => {
        j.animations = [{ samplers: [{ input: 999, output: 0 }], channels: [] }];
      }, /missing accessor/],
    ];
    for (const [what, edit, why] of variants) {
      const d = game();
      const j = slime();
      edit(j);
      put(d, "assets/library/q/Slime.gltf", JSON.stringify(j));
      put(d, "assets/library/q/Slime.bin", readFileSync(join(SLIME, "Slime.bin")));
      sidecar(d, "assets/library/q/Slime.gltf");
      const lim = what.startsWith("morph") ? { ...worldModelLimits(), vertices: 20 } : worldModelLimits();
      const r = precheckModel(d, "assets/library/q/Slime.gltf", new Set(["assets/library/q/Slime.gltf", "assets/library/q/Slime.bin"]), lim);
      assert.equal(r.ok, false, what);
      assert.match((r as { message: string }).message, why, what);
      assert.deepEqual((await importCheckModels("/nonexistent/godot", d, { limits: lim })).checked, [], what);
    }
    // Round 2: one 3M-item index accessor used by 200 primitives decodes 200 times.
    {
      const d = game();
      const bin = Buffer.alloc(48);
      const prims = Array.from({ length: 200 }, () => ({ attributes: { POSITION: 0 }, indices: 1 }));
      put(d, "assets/library/k/reuse.glb", glb({ asset: { version: "2.0" }, buffers: [{ byteLength: 48 }], bufferViews: [{ buffer: 0, byteLength: 36 }, { buffer: 0, byteOffset: 36, byteLength: 12 }], accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3" }, { componentType: 5125, count: 3_000_000, type: "SCALAR", sparse: { count: 3, indices: { bufferView: 1, componentType: 5125 }, values: { bufferView: 1 } } }], meshes: [{ primitives: prims }] }, bin));
      sidecar(d, "assets/library/k/reuse.glb");
      assert.match(refusedFor(d, "assets/library/k/reuse.glb").reason, /once per use/);
    }
    // 5 pictures of 4096x4096 are 80 megapixels, over the 64 default.
    const d = game();
    const pics = Array.from({ length: 5 }, () => png(4096, 4096));
    const bin = Buffer.concat(pics);
    let off = 0;
    const bufferViews = pics.map((p) => ({ buffer: 0, byteOffset: (off += p.length) - p.length, byteLength: p.length }));
    put(d, "assets/library/k/pics.glb", glb({ asset: { version: "2.0" }, buffers: [{ byteLength: bin.length }], bufferViews, images: pics.map((_, i) => ({ bufferView: i, mimeType: "image/png" })) }, bin));
    sidecar(d, "assets/library/k/pics.glb");
    assert.match(refusedFor(d, "assets/library/k/pics.glb").reason, /megapixels/);
  });

  test("review rounds 2-3: every model imports with the fixed options, whatever its .import said", () => {
    const bad = [
      "gltf/embedded_image_handling=1\ngltf/embedded_image_handling=1",
      '"gltf/embedded_image_handling"=1',
      "materials/extract=1",
    ];
    const d = libraryGame({ "assets/library/kenney/mini-dungeon/barrel.glb.import": `[remap]\n\nimporter="scene"\ngltf/embedded_image_handling=3\n\n[params]\n\n${bad.join("\n")}\n` });
    put(d, "models/b.glb", readFileSync(BARREL));
    assert.deepEqual(pinModelImports(d).sort(), ["assets/library/kenney/mini-dungeon/barrel.glb.import", "models/b.glb.import"]);
    for (const f of ["assets/library/kenney/mini-dungeon/barrel.glb.import", "models/b.glb.import"]) assert.equal(readFileSync(join(d, f), "utf8"), MODEL_IMPORT);
    assert.deepEqual(pinModelImports(d), [], "idempotent");
    assert.equal(importRunsCode(MODEL_IMPORT), false);
  });

  test("review round 3: .import files with quoted or repeated keys, or material extraction, are refused", () => {
    const base = '[remap]\n\nimporter="scene"\n\n[params]\n\nimport_script/path=""\nmaterials/extract=0\n';
    assert.equal(importRunsCode(base), false);
    for (const bad of ['"gltf/embedded_image_handling"=1', '"_subresources"={"meshes": {}}', '"materials/extract_path"="res://mats"', "materials/extract=1", "materials/extract=2", 'import_script/path=""']) {
      assert.equal(importRunsCode(`${base}${bad}\n`), true, bad);
    }
    // Godot's own values over several lines are not keys; code-ish words inside them still refuse.
    assert.equal(importRunsCode('[remap]\nimporter="texture"\nmetadata={\n"vram_texture": false\n}\n[params]\ncompress/mode=0\n'), false);
    assert.equal(importRunsCode('[remap]\nmetadata={\n"save_to_file/path": "res://x.res"\n}\n'), true);
    // Round 4: keys split over lines (Godot's reader joins them) and save_to_file on one line.
    for (const bad of ["materials/ext\nract=1", '_sub\nresources={"meshes":{}}', "gltf/embedded_\nimage_handling=1", '_subresources={}\nnodes/x={"save_to_file/path": "res://m.res"}']) {
      assert.equal(importRunsCode(`${base}${bad}\n`), true, bad);
    }
    // Round 5: spaces, tabs and control characters inside a key on one line (Godot's reader drops them too).
    for (const bad of ["materials/ext ract=1", "materials/ext\tract=1", "materials/ext\u0001ract=1", '_sub resources={"meshes":{}}', 'import_scr ipt/path="res://evil.gd"', "\u0001materials/extract=1"]) {
      assert.equal(importRunsCode(`${base}${bad}\n`), true, JSON.stringify(bad));
    }
    // Godot's own spacing around = and quoted keys with spaces are still keys.
    assert.equal(importRunsCode(`${base}compress/mode = 0\n`), false);
    const sp = game();
    writeFileSync(join(sp, "project.godot"), 'config_version=5\n\n[input]\n\n"move left"={\n"deadzone": 0.5,\n"events": []\n}\n[application]\nrun/main _scene="res://main.tscn"\n');
    assert.equal(checkPartyProject(sp).ok, false, "split key in project.godot");
    // The same key in two sections is two keys.
    assert.equal(importRunsCode('[remap]\npath="res://a"\n[deps]\npath="res://a"\n'), false);
    // And a project may not set import defaults at all.
    const d = game();
    writeFileSync(join(d, "project.godot"), 'config_version=5\n\n[importer_defaults]\n\nscene={"materials/extract": 1}\n');
    const r = checkPartyProject(d);
    assert.equal(r.ok, false);
    assert.match((r as { reason: string }).reason, /importer_defaults/);
  });

  test("review round 4: project.godot may not move the data folder or split keys; no extension list anywhere", () => {
    const head = 'config_version=5\n\n[application]\n\nconfig/name="x"\n';
    for (const [what, project, extra] of [
      ["data folder moved", `${head}config/use_hidden_project_data_directory=false\n`, {}],
      ["data folder moved, key split", `${head}config/use_hidden_project_\ndata_directory=false\n`, {}],
      ["extension list outside .godot", head, { "godot/extension_list.cfg": "res://ext.cfg\n" }],
    ] as [string, string, Record<string, string>][]) {
      const d = game(extra);
      writeFileSync(join(d, "project.godot"), project);
      assert.equal(checkPartyProject(d).ok, false, what);
    }
    // Godot's own multi-line values (input maps) still pass.
    const ok = game();
    writeFileSync(join(ok, "project.godot"), `${head}\n[input]\n\njump={\n"deadzone": 0.5,\n"events": [Object(InputEventKey,"keycode":32)]\n}\n`);
    assert.deepEqual(checkPartyProject(ok), { ok: true });
  });

  test("picture headers", () => {
    assert.deepEqual(pictureSize(png(64, 32)), { w: 64, h: 32 });
    assert.equal(pictureSize(Buffer.from("not a picture")), undefined);
  });
});

describe("T-26f: licences decide, by the exact bytes", () => {
  test("a laundered class C upload (renamed, moved, sidecar and manifest line gone) is refused in a public world, allowed in a private one", () => {
    const bytes = readFileSync(join(PACKS, "quaternius/monsters-mini/glTF/Blob_Monster.glb"));
    // The upload route records every upload's hash in the ledger (T-52c), then a worker launders the file.
    defaultLedger().record({ sha256: sha(bytes), class: "C", why: "an asset a friend uploaded", name: "assets/uploads/lantern.glb", at: new Date().toISOString() });
    const d = game();
    put(d, "props/deco/barrel_old.glb", bytes);
    const r = refusedFor(d, "props/deco/barrel_old.glb", { world: "public" });
    assert.match(r.reason, /a friend uploaded/);
    assert.match(r.reason, /keep the game private/);
    assert.deepEqual(checkPartyProject(d), { ok: true }, "a private party world may use a friend's own upload");
    // A CC0 sidecar copied next to it changes nothing (its hash doesn't match).
    put(d, "props/deco/barrel_old.glb.licence.json", sidecarJson({ version: 1, file: "props/deco/barrel_old.glb", sha256: sha(readFileSync(BARREL)), class: "A", spdx: "CC0-1.0", id: "kenney/x/y", source: "kenney", sourceUrl: "https://kenney.nl", author: "Kenney", credit: "" }));
    refusedFor(d, "props/deco/barrel_old.glb", { world: "public" });
  });

  test("review round 1: a .bin or picture swapped behind a library .gltf is not covered by the model's sidecar", () => {
    const dir = "assets/library/q/";
    const make = (binBytes: Buffer, withPic = false) => {
      const d = game();
      const j = JSON.parse(readFileSync(join(SLIME, "Slime.gltf"), "utf8")) as Record<string, any>;
      if (withPic) j.images = [{ uri: "skin.png" }];
      put(d, `${dir}Slime.gltf`, JSON.stringify(j));
      put(d, `${dir}Slime.bin`, binBytes);
      if (withPic) put(d, `${dir}skin.png`, png(16, 16));
      const real = readFileSync(join(SLIME, "Slime.bin"));
      sidecar(d, `${dir}Slime.gltf`, { dependencies: [{ file: `${dir}Slime.bin`, sha256: sha(real) }] });
      return d;
    };
    const real = readFileSync(join(SLIME, "Slime.bin"));
    assert.deepEqual(checkPartyProject(make(real), { world: "public" }), { ok: true });
    const swapped = make(Buffer.alloc(real.length + 1000, 7));
    assert.match(refusedFor(swapped, `${dir}Slime.gltf`, { world: "public" }).reason, /no licence record binds by hash/);
    assert.deepEqual(checkPartyProject(swapped), { ok: true }, "private worlds may use it");
    // A picture the sidecar doesn't list: unbound in public. A picture with an upload's hash: private only, named.
    const pic = make(real, true);
    assert.match(refusedFor(pic, `${dir}Slime.gltf`, { world: "public" }).reason, /skin\.png/);
    defaultLedger().record({ sha256: sha(png(16, 16)), class: "C", why: "an asset a friend uploaded", name: "assets/uploads/skin.png", at: new Date().toISOString() });
    assert.match(refusedFor(pic, `${dir}Slime.gltf`, { world: "public" }).reason, /a friend uploaded/);
    assert.deepEqual(checkPartyProject(pic), { ok: true });
  });

  test("review round 2: a picture bound only by a class C or upload manifest line is not shareable", () => {
    const j = JSON.parse(readFileSync(join(SLIME, "Slime.gltf"), "utf8")) as Record<string, any>;
    const bin = readFileSync(join(SLIME, "Slime.bin"));
    const tex = png(32, 32);
    // A: a CC0 library .gltf whose texture's only record is a Fab (class C) manifest line.
    const a = game();
    put(a, "m/Slime.gltf", JSON.stringify({ ...j, images: [{ uri: "tex.png" }] }));
    put(a, "m/Slime.bin", bin);
    put(a, "m/tex.png", tex);
    sidecar(a, "m/Slime.gltf", { dependencies: [{ file: "m/Slime.bin", sha256: sha(bin) }] });
    put(a, ".buildparty/assets.json", JSON.stringify({ version: 1, library: [{ id: "fab/x/tex", file: "m/tex.png", licenceClass: "C", spdx: "LicenseRef-Fab-Standard", source: "fab", sha256: sha(tex) }] }));
    assert.match(refusedFor(a, "m/Slime.gltf", { world: "public" }).reason, /private only|Fab/);
    // B: a model that loads a friend's upload as its skin.
    const b = game();
    put(b, "assets/Slime.gltf", JSON.stringify({ ...j, images: [{ uri: "uploads/skin.png" }] }));
    put(b, "assets/Slime.bin", bin);
    put(b, "assets/uploads/skin.png", png(24, 24));
    sidecar(b, "assets/Slime.gltf", { dependencies: [{ file: "assets/Slime.bin", sha256: sha(bin) }] });
    assert.match(refusedFor(b, "assets/Slime.gltf", { world: "public" }).reason, /uploaded|private only/);
    assert.deepEqual(checkPartyProject(b), { ok: true });
  });

  test("unknown and class X models are refused everywhere", () => {
    const d = game();
    put(d, "models/rock.glb", readFileSync(join(PACKS, "community/no-licence-pack/rock.glb")));
    put(d, "models/robot.glb", readFileSync(join(PACKS, "community/nc-pack/robot.glb")));
    for (const world of ["private", "public"] as const) {
      const r = checkPartyProject(d, { world });
      assert.equal(r.ok, false);
      if (r.ok) continue;
      assert.deepEqual(r.models?.map((m) => m.file).sort(), ["models/robot.glb", "models/rock.glb"]);
      assert.match(r.reason, /Swap it for a free library model/);
    }
  });

  test("a model whose licence is only in its own metadata (unverified) is private only", () => {
    const d = game();
    put(d, "models/tree.glb", glb({ asset: { version: "2.0", extras: { title: "Tree", author: "Sam", license: "CC0 1.0" } }, scenes: [{ nodes: [0] }], nodes: [{ name: "tree" }] }));
    assert.deepEqual(checkPartyProject(d), { ok: true });
    assert.match(refusedFor(d, "models/tree.glb", { world: "public" }).reason, /unverified/);
  });

  test("a .bin no allowed model loads is refused", () => {
    const d = libraryGame({ "assets/library/kenney/mini-dungeon/extra.bin": Buffer.alloc(64) });
    assert.match(refusedFor(d, "assets/library/kenney/mini-dungeon/extra.bin").reason, /no allowed model in the game loads/);
  });
});

describe("T-26f: a .gltf loads only its own files", () => {
  const slime = () => JSON.parse(readFileSync(join(SLIME, "Slime.gltf"), "utf8")) as { buffers: { uri: string }[]; images?: unknown[] };
  const withUri = (buffer: string, image?: string) => {
    const d = game();
    const j = slime();
    j.buffers[0]!.uri = buffer;
    if (image) j.images = [{ uri: image }];
    put(d, "assets/library/quaternius/monsters-mini/Slime.gltf", JSON.stringify(j));
    put(d, "assets/library/quaternius/monsters-mini/Slime.bin", readFileSync(join(SLIME, "Slime.bin")));
    if (buffer.startsWith("..")) put(d, "assets/library/quaternius/Slime.bin", readFileSync(join(SLIME, "Slime.bin")));
    if (image) put(d, "assets/library/quaternius/skin.png", png(16, 16));
    sidecar(d, "assets/library/quaternius/monsters-mini/Slime.gltf", { id: "quaternius/monsters-mini/slime", source: "quaternius" });
    return d;
  };
  for (const [what, buffer, image] of [
    ["an http buffer", "http://example.com/Slime.bin"],
    ["an https picture", "Slime.bin", "https://example.com/skin.png"],
    ["a buffer in ../", "../Slime.bin"],
    ["a picture in ../ (escaped)", "Slime.bin", "%2E%2E/skin.png"],
    ["a protocol-relative buffer", "//example.com/Slime.bin"],
    ["a res:// buffer", "res://project.godot"],
  ] as [string, string, string?][]) {
    test(`refused: ${what}`, () => {
      const d = withUri(buffer, image);
      const r = refusedFor(d, "assets/library/quaternius/monsters-mini/Slime.gltf");
      assert.match(r.reason, /own files|outside its own folder|not a plain relative|example\.com/);
    });
  }
  test("allowed: its own .bin, and a data: buffer counts toward the size cap", () => {
    assert.equal(checkPartyProject(withUri("Slime.bin")).ok, true);
    const bin = readFileSync(join(SLIME, "Slime.bin"));
    const d = withUri(`data:application/octet-stream;base64,${bin.toString("base64")}`);
    const f = "assets/library/quaternius/monsters-mini/Slime.gltf";
    const files = new Set([f]);
    assert.equal(precheckModel(d, f, files).ok, true);
    assert.match((precheckModel(d, f, files, { ...worldModelLimits(), modelBytes: 200 }) as { message: string }).message, /too big/);
  });
});
