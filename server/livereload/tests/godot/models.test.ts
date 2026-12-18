/**
 * T-26f with real Godot (GODOT=<binary>): a live patch (T-20) that adds a
 * CC0 library model passes the model checks, the sandboxed import check, and
 * Godot's exporter packs the imported scene into the .pck the world loads.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { sidecarJson } from "../../../assets/catalog/sidecar.ts";
import { buildPack, importGame } from "../../src/pack.ts";

const GODOT = process.env.GODOT;
const BARREL = fileURLToPath(new URL("../../../assets/catalog/fixtures/packs/kenney/mini-dungeon/Models/GLB format/barrel.glb", import.meta.url));
const MODEL = "assets/library/kenney/mini-dungeon/barrel.glb";
const dirs: string[] = [];
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

test("a live patch adding a CC0 library model packs its imported scene", { skip: !GODOT && "GODOT not set", timeout: 300_000 }, async () => {
  const d = mkdtempSync(join(tmpdir(), "bp-t26f-patch-godot-"));
  dirs.push(d);
  const put = (f: string, b: string | Buffer) => {
    mkdirSync(dirname(join(d, f)), { recursive: true });
    writeFileSync(join(d, f), b);
  };
  put("project.godot", 'config_version=5\n\n[application]\n\nconfig/name="patch"\n');
  put(MODEL, readFileSync(BARREL));
  const sha = createHash("sha256").update(readFileSync(BARREL)).digest("hex");
  put(`${MODEL}.licence.json`, sidecarJson({ version: 1, file: MODEL, sha256: sha, class: "A", spdx: "CC0-1.0", id: "kenney/mini-dungeon/barrel", source: "kenney", sourceUrl: "https://kenney.nl/assets/mini-dungeon", author: "Kenney", credit: "Mini Dungeon by Kenney (CC0)" }));
  const out = `${d}.pck`;
  dirs.push(out);
  const r = await buildPack({ godot: GODOT!, gameDir: d, files: [`res://${MODEL}`], outFile: out });
  assert.ok(r.bytes > 0);
  const pck = readFileSync(out).toString("latin1");
  assert.match(pck, /barrel\.glb\.import/);
  assert.match(pck, /\.godot\/imported\/barrel\.glb-[0-9a-f]+\.scn/);
});

/** A real 8x8 RGBA PNG. */
function png(): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b: Buffer) => {
    let c = 0xffffffff;
    for (const x of b) c = crcTable[(c ^ x) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (t: string, d: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(d.length);
    const td = Buffer.concat([Buffer.from(t, "latin1"), d]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(8, 0);
  ihdr.writeUInt32BE(8, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  const raw = Buffer.concat(Array.from({ length: 8 }, () => Buffer.concat([Buffer.from([0]), Buffer.alloc(32, 0xc0)])));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

/** A textured triangle GLB with the PNG embedded in its binary chunk. */
function texturedGlb(): Buffer {
  const pad = (b: Buffer) => (b.length % 4 ? Buffer.concat([b, Buffer.alloc(4 - (b.length % 4))]) : b);
  const pos = Buffer.from(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer);
  const uv = Buffer.from(new Float32Array([0, 0, 1, 0, 0, 1]).buffer);
  const pic = png();
  const bin = Buffer.concat([pos, uv, pad(pic)]);
  const json = {
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
    textures: [{ source: 0 }],
    images: [{ bufferView: 2, mimeType: "image/png" }],
    buffers: [{ byteLength: bin.length }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: 36 },
      { buffer: 0, byteOffset: 36, byteLength: 24 },
      { buffer: 0, byteOffset: 60, byteLength: pic.length },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [0, 0, 0], max: [1, 1, 0] },
      { bufferView: 1, componentType: 5126, count: 3, type: "VEC2" },
    ],
  };
  const j = Buffer.from(JSON.stringify(json));
  const jp = j.length % 4 ? Buffer.concat([j, Buffer.alloc(4 - (j.length % 4), 0x20)]) : j;
  const ch = (len: number, type: string) => {
    const h = Buffer.alloc(8);
    h.writeUInt32LE(len, 0);
    h.write(type, 4, "latin1");
    return h;
  };
  const body = Buffer.concat([ch(jp.length, "JSON"), jp, ch(bin.length, "BIN\0"), bin]);
  const head = Buffer.alloc(12);
  head.write("glTF", 0, "latin1");
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(12 + body.length, 8);
  return Buffer.concat([head, body]);
}

test("a world's import keeps a model's embedded pictures inside the scene (no loose PNG copies)", { skip: !GODOT && "GODOT not set", timeout: 300_000 }, async () => {
  const d = mkdtempSync(join(tmpdir(), "bp-t26f-embed-"));
  dirs.push(d);
  const put = (f: string, b: string | Buffer) => {
    mkdirSync(dirname(join(d, f)), { recursive: true });
    writeFileSync(join(d, f), b);
  };
  const f = "assets/uploads/lamp.glb";
  put("project.godot", 'config_version=5\n\n[application]\n\nconfig/name="embed"\n');
  put(f, texturedGlb());
  // Like the catalog's .import (extract textures, Godot's default), plus a second model whose .import asks to extract its materials.
  put(`${f}.import`, '[remap]\n\nimporter="scene"\n\n[params]\n\nimport_script/path=""\ngltf/embedded_image_handling=1\n');
  put("assets/uploads/lamp2.glb", texturedGlb());
  const log = `${d}.log`;
  dirs.push(log);
  await importGame(GODOT!, d, log);
  assert.match(readFileSync(join(d, `${f}.import`), "utf8"), /gltf\/embedded_image_handling=3/);
  const loose = readdirSync(join(d, "assets/uploads")).filter((n) => /\.(png|tres|res|material)$/i.test(n));
  assert.deepEqual(loose, [], "no extracted picture or material next to the models");
  assert.ok(existsSync(join(d, ".godot/imported")));
  assert.ok(readdirSync(join(d, ".godot/imported")).some((n) => /^lamp\.glb-[0-9a-f]+\.scn$/.test(n)), "the scene was imported");
});
