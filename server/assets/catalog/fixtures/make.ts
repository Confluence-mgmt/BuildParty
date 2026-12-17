// Regenerates the committed fixture packs (tiny, made by BuildParty, CC0).
// They stand in for the real sources in `ci`, where asset hosts are not used:
// two Kenney-style packs, a Quaternius-style pack, recorded Poly Haven and
// ambientCG API answers with their files, and packs whose licences must be
// refused (NC, SA, none) or credited (CC-BY).
// Run: node --import tsx server/assets/catalog/fixtures/make.ts
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { zipSync } from "fflate";
import sharp from "sharp";

const ROOT = dirname(fileURLToPath(import.meta.url));
const put = (rel: string, body: string | Buffer) => {
  const p = join(ROOT, rel);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, body);
};

/** A unit cube (12 triangles) as glTF: JSON plus one buffer. */
function cube(name: string): { json: Record<string, unknown>; bin: Buffer } {
  const p = [-0.5, 0.5];
  const pos: number[] = [];
  for (const x of p) for (const y of p) for (const z of p) pos.push(x, y, z);
  const idx = [0, 1, 3, 0, 3, 2, 4, 6, 7, 4, 7, 5, 0, 4, 5, 0, 5, 1, 2, 3, 7, 2, 7, 6, 0, 2, 6, 0, 6, 4, 1, 5, 7, 1, 7, 3];
  const posBuf = Buffer.from(new Float32Array(pos).buffer);
  const idxBuf = Buffer.from(new Uint16Array(idx).buffer);
  const bin = Buffer.concat([posBuf, idxBuf]);
  const json = {
    asset: { version: "2.0", generator: "BuildParty fixture" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name, mesh: 0 }],
    meshes: [{ name, primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    buffers: [{ byteLength: bin.length }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: posBuf.length, target: 34962 },
      { buffer: 0, byteOffset: posBuf.length, byteLength: idxBuf.length, target: 34963 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 8, type: "VEC3", min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] },
      { bufferView: 1, componentType: 5123, count: idx.length, type: "SCALAR" },
    ],
  };
  return { json, bin };
}

function pad(b: Buffer, fill: number): Buffer {
  const n = (4 - (b.length % 4)) % 4;
  return n ? Buffer.concat([b, Buffer.alloc(n, fill)]) : b;
}

function glb(name: string): Buffer {
  const { json, bin } = cube(name);
  const j = pad(Buffer.from(JSON.stringify(json)), 0x20);
  const b = pad(bin, 0);
  const head = Buffer.alloc(12);
  head.writeUInt32LE(0x46546c67, 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(12 + 8 + j.length + 8 + b.length, 8);
  const ch = (len: number, type: number) => {
    const h = Buffer.alloc(8);
    h.writeUInt32LE(len, 0);
    h.writeUInt32LE(type, 4);
    return h;
  };
  return Buffer.concat([head, ch(j.length, 0x4e4f534a), j, ch(b.length, 0x004e4942), b]);
}

function gltf(name: string, binName: string): { gltf: string; bin: Buffer } {
  const { json, bin } = cube(name);
  (json.buffers as { uri?: string }[])[0].uri = binName;
  return { gltf: JSON.stringify(json, null, 1), bin };
}

const png = (w: number, h: number, hex: string) => sharp({ create: { width: w, height: h, channels: 4, background: hex } }).png().toBuffer();

async function sheet(frames: number, size: number): Promise<Buffer> {
  const colours = ["#f2c14e", "#f78154", "#4d9078", "#5fad56"];
  const tiles = await Promise.all(Array.from({ length: frames }, (_, i) => png(size, size, colours[i % colours.length])));
  return sharp({ create: { width: size * frames, height: size, channels: 4, background: "#00000000" } })
    .composite(tiles.map((input, i) => ({ input, left: i * size, top: 0 })))
    .png()
    .toBuffer();
}

function audio(ext: "ogg" | "wav", freq: number): Buffer {
  const out = join(ROOT, `.tmp-${process.pid}.${ext}`);
  const codec = ext === "ogg" ? ["-c:a", "libvorbis", "-q:a", "0"] : ["-c:a", "pcm_s16le"];
  execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", `sine=frequency=${freq}:duration=0.25`, "-ac", "1", "-ar", "22050", ...codec, "-map_metadata", "-1", "-fflags", "+bitexact", out]);
  const b = readFileSync(out);
  rmSync(out);
  return b;
}

const KENNEY_LICENSE = `

	Mini Dungeon (fixture)

	------------------------------

	License: (Creative Commons Zero, CC0)
	http://creativecommons.org/publicdomain/zero/1.0/

	You can use this content for personal, educational, and commercial purposes.

	Support by crediting 'Kenney' or 'www.kenney.nl' (this is not a requirement)
`;

const CC0 = "Licence: CC0 1.0 Universal (public domain). https://creativecommons.org/publicdomain/zero/1.0/\n";

async function main() {
  for (const d of ["packs", "polyhaven", "ambientcg"]) rmSync(join(ROOT, d), { recursive: true, force: true });

  // Kenney: 3D pack with GLB and OBJ of the same models, previews.
  const k = "packs/kenney/mini-dungeon";
  put(`${k}/License.txt`, KENNEY_LICENSE);
  put(`${k}/Preview.png`, await png(32, 16, "#6b4f3a"));
  for (const m of ["barrel", "chest-wood", "wall-stone"]) {
    put(`${k}/Models/GLB format/${m}.glb`, glb(m));
    put(`${k}/Previews/${m}.png`, await png(16, 16, "#8c6a4f"));
  }
  put(`${k}/Models/OBJ format/barrel.obj`, "o barrel\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n");
  // Kenney: 2D + audio pack: a sprite sheet with a frame sidecar, a tile, sounds.
  const u = "packs/kenney/pixel-platformer-mini";
  put(`${u}/License.txt`, KENNEY_LICENSE.replace("Mini Dungeon", "Pixel Platformer Mini"));
  put(`${u}/Tilesheet/coin_sheet.png`, await sheet(4, 16));
  put(`${u}/Tilesheet/coin_sheet.json`, JSON.stringify({ frameWidth: 16, frameHeight: 16, fps: 8 }) + "\n");
  put(`${u}/Tiles/tile_grass.png`, await png(16, 16, "#5fad56"));
  put(`${u}/Audio/coin_pickup.ogg`, audio("ogg", 880));
  put(`${u}/Audio/jump_short.wav`, audio("wav", 440));

  // Quaternius: glTF with a separate .bin, and a GLB.
  const q = "packs/quaternius/monsters-mini";
  put(`${q}/License.txt`, `Monsters Mini (fixture) by Quaternius\n${CC0}`);
  const slime = gltf("Slime", "Slime.bin");
  put(`${q}/glTF/Slime.gltf`, slime.gltf);
  put(`${q}/glTF/Slime.bin`, slime.bin);
  put(`${q}/glTF/Blob_Monster.glb`, glb("Blob_Monster"));

  // Packs that must be refused, and one that needs a credit line.
  put("packs/community/nc-pack/LICENSE.txt", "Creative Commons Attribution-NonCommercial 4.0 (CC BY-NC 4.0)\n");
  put("packs/community/nc-pack/robot.glb", glb("robot"));
  put("packs/community/sa-pack/LICENSE.txt", "CC BY-SA 4.0: Attribution-ShareAlike\n");
  put("packs/community/sa-pack/tree.png", await png(16, 16, "#2d6a4f"));
  put("packs/community/no-licence-pack/rock.glb", glb("rock"));
  put("packs/community/cc-by-pack/LICENSE.txt", "CC-BY 4.0 https://creativecommons.org/licenses/by/4.0/\nAuthor: Ada Pixel\n");
  put("packs/community/cc-by-pack/lantern.png", await png(16, 16, "#ffd166"));

  // Poly Haven: recorded /assets and /files answers (shape of api.polyhaven.com).
  const crate = gltf("wooden_crate_02", "wooden_crate_02.bin");
  put("polyhaven/dl/wooden_crate_02/wooden_crate_02_1k.gltf", crate.gltf);
  put("polyhaven/dl/wooden_crate_02/wooden_crate_02.bin", crate.bin);
  put("polyhaven/dl/rocky_terrain/rocky_terrain_diff_1k.png", await png(16, 16, "#7d6e5d"));
  put("polyhaven/dl/rocky_terrain/rocky_terrain_nor_gl_1k.png", await png(16, 16, "#8080ff"));
  put("polyhaven/dl/wooden_crate_02/thumb.png", await png(16, 16, "#9c6644"));
  put("polyhaven/dl/rocky_terrain/thumb.png", await png(16, 16, "#7d6e5d"));
  const dl = "https://dl.polyhaven.org/file/ph-assets";
  put(
    "polyhaven/api/assets.json",
    JSON.stringify(
      {
        wooden_crate_02: { name: "Wooden Crate 02", type: 2, authors: { "Jorge Camacho": "All" }, categories: ["props", "containers"], tags: ["crate", "wood", "box", "storage"], polycount: 12, thumbnail_url: `${dl}/wooden_crate_02/thumb.png`, max_resolution: [4096, 4096] },
        rocky_terrain: { name: "Rocky Terrain", type: 1, authors: { "Rob Tuytel": "All" }, categories: ["terrain", "rock"], tags: ["rocky", "ground", "stones"], thumbnail_url: `${dl}/rocky_terrain/thumb.png`, dimensions: [2000, 2000] },
      },
      null,
      1,
    ),
  );
  const f = (path: string, size = 100) => ({ url: `${dl}/${path}`, size, md5: "fixture" });
  put("polyhaven/api/files/wooden_crate_02.json", JSON.stringify({ gltf: { "1k": { gltf: { ...f("wooden_crate_02/wooden_crate_02_1k.gltf"), include: { "wooden_crate_02.bin": f("wooden_crate_02/wooden_crate_02.bin") } } } } }, null, 1));
  put("polyhaven/api/files/rocky_terrain.json", JSON.stringify({ Diffuse: { "1k": { png: f("rocky_terrain/rocky_terrain_diff_1k.png") } }, nor_gl: { "1k": { png: f("rocky_terrain/rocky_terrain_nor_gl_1k.png") } } }, null, 1));

  // ambientCG: recorded /api/v3/assets answer plus the 1K-PNG zip of one material.
  const zip = zipSync({ "Bricks090_1K-PNG_Color.png": new Uint8Array(await png(16, 16, "#a4442e")), "Bricks090_1K-PNG_NormalGL.png": new Uint8Array(await png(16, 16, "#8080ff")) }, { mtime: new Date("2026-01-01T00:00:00Z") });
  put("ambientcg/dl/Bricks090_1K-PNG.zip", Buffer.from(zip));
  put("ambientcg/dl/Bricks090_thumb.png", await png(16, 16, "#a4442e"));
  put(
    "ambientcg/api/assets.json",
    JSON.stringify(
      {
        foundAssets: [
          {
            id: "Bricks090",
            type: "material",
            title: "Bricks 090",
            url: "https://ambientcg.com/a/Bricks090",
            tags: ["bricks", "wall", "red", "pbr"],
            thumbnails: { "256-PNG": "https://ambientcg.com/fixture/Bricks090_thumb.png" },
            downloads: [{ attribute: "1K-PNG", extension: "zip", size: zip.length, url: "https://ambientcg.com/get?file=Bricks090_1K-PNG.zip" }],
          },
        ],
        nextPageHttp: null,
      },
      null,
      1,
    ),
  );
}

await main();
