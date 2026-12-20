// UI-8 "change these things": a deterministic palette remap of a library
// asset already imported into a game. 2D (PNG): every opaque pixel near a
// "from" colour moves by the same offset to its "to" colour, so shading
// inside a colour band survives. 3D (GLB, glTF): the base colour factor of
// each material near a "from" colour becomes its "to" colour (textures are
// left alone). No model, no key, same input same bytes.
//
// The recoloured copy sits next to the original under assets/library/ with
// its own Godot .import and a licence sidecar bound to its new sha256 (the
// T-52c rule), and joins the original's manifest line (`files`, `variants`),
// so the publish check and the live-world model gate both still find its
// licence and credit.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import sharp from "sharp";
import { readManifest, writeManifest } from "../src/manifest.ts";
import { parseSidecar, sidecarJson, sidecarOf, type LicenceSidecar } from "../catalog/sidecar.ts";
import { libraryImport } from "./godot-import.ts";
import { writeCredits } from "./credits.ts";

export interface ColourSwap {
  from: string;
  to: string;
}

/** One colour an asset uses: share of opaque pixels (2D) or a material (3D). */
export interface AssetColour {
  hex: string;
  /** 2D: share of opaque pixels, 0..1. 3D: share of materials. */
  share: number;
  /** 3D: the material's name. */
  material?: string;
}

/** How far (RGB distance, 0..441) a colour may be from a "from" colour and still move. */
export const DEFAULT_TOLERANCE = 48;
export const MAX_SWAPS = 6;

const HEX = /^#?([0-9a-f]{6})$/i;

export function parseHex(h: string): [number, number, number] {
  const m = HEX.exec(h.trim());
  if (!m) throw new Error(`not a colour: ${JSON.stringify(h)} (use #rrggbb)`);
  const n = parseInt(m[1]!, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function toHex([r, g, b]: readonly number[]): string {
  return `#${[r, g, b].map((c) => Math.max(0, Math.min(255, Math.round(c!))).toString(16).padStart(2, "0")).join("")}`;
}

const dist = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);

export function checkSwaps(swaps: ColourSwap[]): { from: number[]; to: number[] }[] {
  if (!Array.isArray(swaps) || swaps.length === 0) throw new Error("say which colours to change: at least one {from, to}");
  if (swaps.length > MAX_SWAPS) throw new Error(`at most ${MAX_SWAPS} colour changes at once`);
  return swaps.map((s) => ({ from: parseHex(s.from), to: parseHex(s.to) }));
}

// ------------------------------------------------------------------- 2D

/** The main colours of a PNG: opaque pixels bucketed by 4 bits a channel, most used first. */
export async function pngColours(png: Buffer, max = 6): Promise<AssetColour[]> {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const buckets = new Map<number, { n: number; exact: Map<number, number> }>();
  let opaque = 0;
  for (let i = 0; i < data.length; i += info.channels) {
    if (data[i + 3]! < 128) continue;
    opaque++;
    const r = data[i]!, g = data[i + 1]!, b = data[i + 2]!;
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const bk = buckets.get(key) ?? { n: 0, exact: new Map() };
    bk.n++;
    const ex = (r << 16) | (g << 8) | b;
    bk.exact.set(ex, (bk.exact.get(ex) ?? 0) + 1);
    buckets.set(key, bk);
  }
  if (opaque === 0) return [];
  return [...buckets.entries()]
    .sort((a, b) => b[1].n - a[1].n || a[0] - b[0])
    .slice(0, max)
    .map(([, bk]) => {
      const [ex] = [...bk.exact.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]!;
      return { hex: toHex([(ex >> 16) & 255, (ex >> 8) & 255, ex & 255]), share: Math.round((bk.n / opaque) * 1000) / 1000 };
    });
}

/** Remaps a PNG's colours. Each opaque pixel takes the nearest swap within the tolerance, else stays. */
export async function remapPng(png: Buffer, swaps: ColourSwap[], tolerance = DEFAULT_TOLERANCE): Promise<{ png: Buffer; changed: number }> {
  const s = checkSwaps(swaps);
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  let changed = 0;
  for (let i = 0; i < data.length; i += info.channels) {
    if (data[i + 3] === 0) continue;
    const px = [data[i]!, data[i + 1]!, data[i + 2]!];
    let best: (typeof s)[number] | undefined;
    let bestD = Infinity;
    for (const sw of s) {
      const d = dist(px, sw.from);
      if (d <= tolerance && d < bestD) {
        best = sw;
        bestD = d;
      }
    }
    if (!best) continue;
    for (let c = 0; c < 3; c++) data[i + c] = Math.max(0, Math.min(255, best.to[c]! + px[c]! - best.from[c]!));
    changed++;
  }
  const out = await sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels as 4 } }).png().toBuffer();
  return { png: out, changed };
}

// ------------------------------------------------------------------- 3D

const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const srgb = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);

/** glTF base colour factors are linear; people pick sRGB. */
export function factorToHex(f: readonly number[] | undefined): string {
  const v = f ?? [1, 1, 1, 1];
  return toHex([0, 1, 2].map((i) => srgb(Math.max(0, Math.min(1, v[i] ?? 1))) * 255));
}

export function hexToFactor(hex: string, alpha = 1): number[] {
  return [...parseHex(hex).map((c) => Math.round(lin(c / 255) * 1e6) / 1e6), alpha];
}

interface GltfJson {
  materials?: { name?: string; pbrMetallicRoughness?: { baseColorFactor?: number[] } }[];
  [k: string]: unknown;
}

export function gltfColours(json: GltfJson): AssetColour[] {
  const mats = json.materials ?? [];
  return mats.map((m, i) => ({ hex: factorToHex(m.pbrMetallicRoughness?.baseColorFactor), share: Math.round((1 / mats.length) * 1000) / 1000, material: m.name ?? `material ${i}` }));
}

export function remapGltfJson(json: GltfJson, swaps: ColourSwap[], tolerance = DEFAULT_TOLERANCE): number {
  const s = checkSwaps(swaps);
  let changed = 0;
  for (const m of json.materials ?? []) {
    const cur = m.pbrMetallicRoughness?.baseColorFactor;
    const px = parseHex(factorToHex(cur));
    let best: ColourSwap | undefined;
    let bestD = Infinity;
    s.forEach((sw, i) => {
      const d = dist(px, sw.from);
      if (d <= tolerance && d < bestD) {
        best = swaps[i];
        bestD = d;
      }
    });
    if (!best) continue;
    m.pbrMetallicRoughness = { ...m.pbrMetallicRoughness, baseColorFactor: hexToFactor(best.to, cur?.[3] ?? 1) };
    changed++;
  }
  return changed;
}

const GLB_MAGIC = 0x46546c67;
const JSON_CHUNK = 0x4e4f534a;

/** The JSON chunk and the rest of a GLB (chunks after the JSON, kept byte for byte). */
export function readGlb(buf: Buffer): { json: GltfJson; rest: Buffer } {
  if (buf.length < 20 || buf.readUInt32LE(0) !== GLB_MAGIC || buf.readUInt32LE(4) !== 2) throw new Error("not a glTF 2.0 GLB");
  const len = buf.readUInt32LE(12);
  if (buf.readUInt32LE(16) !== JSON_CHUNK || 20 + len > buf.length) throw new Error("GLB has no JSON chunk first");
  return { json: JSON.parse(buf.subarray(20, 20 + len).toString("utf8")) as GltfJson, rest: buf.subarray(20 + len) };
}

export function writeGlb(json: GltfJson, rest: Buffer): Buffer {
  let j = Buffer.from(JSON.stringify(json));
  const pad = (4 - (j.length % 4)) % 4;
  if (pad) j = Buffer.concat([j, Buffer.alloc(pad, 0x20)]);
  const head = Buffer.alloc(20);
  head.writeUInt32LE(GLB_MAGIC, 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(20 + j.length + rest.length, 8);
  head.writeUInt32LE(j.length, 12);
  head.writeUInt32LE(JSON_CHUNK, 16);
  return Buffer.concat([head, j, rest]);
}

/** The colours of a PNG, GLB or glTF file's bytes. */
export async function assetColours(file: string, bytes: Buffer): Promise<AssetColour[]> {
  const ext = file.split(".").pop()!.toLowerCase();
  if (ext === "png") return pngColours(bytes);
  if (ext === "glb") return gltfColours(readGlb(bytes).json);
  if (ext === "gltf") return gltfColours(JSON.parse(bytes.toString("utf8")) as GltfJson);
  return [];
}

/** Recolours the bytes of a PNG, GLB or glTF file. */
export async function remapBytes(file: string, bytes: Buffer, swaps: ColourSwap[], tolerance = DEFAULT_TOLERANCE): Promise<{ bytes: Buffer; changed: number }> {
  const ext = file.split(".").pop()!.toLowerCase();
  if (ext === "png") {
    const r = await remapPng(bytes, swaps, tolerance);
    return { bytes: r.png, changed: r.changed };
  }
  if (ext === "glb") {
    const { json, rest } = readGlb(bytes);
    const changed = remapGltfJson(json, swaps, tolerance);
    return { bytes: writeGlb(json, rest), changed };
  }
  if (ext === "gltf") {
    const json = JSON.parse(bytes.toString("utf8")) as GltfJson;
    const changed = remapGltfJson(json, swaps, tolerance);
    return { bytes: Buffer.from(`${JSON.stringify(json, null, 1)}\n`), changed };
  }
  throw new Error(`can't recolour a .${ext} file (PNG sprites, GLB or glTF models only)`);
}

// --------------------------------------------------------------- in a game

export interface RecolourOptions {
  /** Absolute path of the game folder. */
  gameDir: string;
  /** Catalog id of an asset already imported into the game. */
  id: string;
  swaps: ColourSwap[];
  tolerance?: number;
}

export interface RecolourResult {
  id: string;
  /** The recoloured copy, relative to the game folder. */
  file: string;
  resPath: string;
  /** Pixels (2D) or materials (3D) that changed. */
  changed: number;
  swaps: ColourSwap[];
  /** Absolute paths written. */
  written: string[];
}

const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");

function atomicWrite(abs: string, body: Buffer | string): void {
  mkdirSync(dirname(abs), { recursive: true });
  const tmp = `${abs}.tmp-${process.pid}-${Math.random().toString(36).slice(2)}`;
  writeFileSync(tmp, body);
  renameSync(tmp, abs);
}

/**
 * Writes a recoloured copy of an imported library asset next to it
 * (`<name>.recolour-<8 hex>.<ext>`, the hash of the swaps), with its .import
 * and licence sidecar, and adds it to the asset's manifest line.
 */
export async function recolourAsset(o: RecolourOptions): Promise<RecolourResult> {
  const root = resolve(o.gameDir);
  const m = readManifest(root);
  const line = m.library?.find((l) => l.id === o.id);
  if (!line) throw new Error(`${o.id} is not in this game yet: import it first`);
  const swaps = o.swaps.map((s) => ({ from: toHex(parseHex(s.from)), to: toHex(parseHex(s.to)) }));
  const srcAbs = resolve(root, line.file);
  if (!srcAbs.startsWith(root + sep) || !existsSync(srcAbs)) throw new Error(`${line.file} is missing: import ${o.id} again`);
  const { bytes, changed } = await remapBytes(line.file, readFileSync(srcAbs), swaps, o.tolerance);
  if (changed === 0) throw new Error(`none of ${swaps.map((s) => s.from).join(", ")} is in ${line.name}: pick colours it uses`);
  const tag = sha(JSON.stringify([swaps, o.tolerance ?? DEFAULT_TOLERANCE])).slice(0, 8);
  const rel = line.file.replace(/(\.[^./]+)$/, `.recolour-${tag}$1`);
  const abs = join(root, rel);
  const written: string[] = [];
  atomicWrite(abs, bytes);
  written.push(abs);
  const imp = libraryImport(`res://${rel}`, line.kind);
  if (imp) {
    atomicWrite(`${abs}.import`, imp);
    written.push(`${abs}.import`);
  }
  // The original's sidecar, bound to the new bytes (same licence: a recolour is a derived copy).
  const old = parseSidecar(existsSync(join(root, sidecarOf(line.file))) ? readFileSync(join(root, sidecarOf(line.file)), "utf8") : undefined);
  const sc: LicenceSidecar = {
    version: 1,
    file: rel,
    sha256: sha(bytes),
    class: line.licenceClass,
    spdx: line.spdx,
    id: line.id,
    source: line.source,
    sourceUrl: line.pageUrl,
    author: line.author,
    credit: line.credit,
    ...(old?.dependencies?.length ? { dependencies: old.dependencies } : {}),
  };
  atomicWrite(join(root, sidecarOf(rel)), sidecarJson(sc));
  written.push(join(root, sidecarOf(rel)));
  line.files = [...new Set([...(line.files ?? []), rel])];
  line.variants = [...(line.variants ?? []).filter((v) => v.file !== rel), { file: rel, resPath: `res://${rel}`, swaps }];
  writeManifest(root, m);
  writeCredits(root);
  return { id: line.id, file: rel, resPath: `res://${rel}`, changed, swaps, written };
}
