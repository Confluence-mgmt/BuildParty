/**
 * T-26f: 3D models in live party worlds (decision 0026f).
 *
 * T-26b's allowlist (ALLOWED_EXT in godot-env.ts) refused every .glb, .gltf
 * and .bin, so free library models passed T-52c's publish check but could not
 * run in a party's world. This file opens that door only for files that
 * deserve it, in three steps, all before Godot's glTF importer (a big parser
 * of untrusted bytes) ever sees a file:
 *
 * 1. Licence (`worldModels`): the T-52c licence report must accept that exact
 *    file (by sidecar, manifest sha256 or kit hash), and its class must fit
 *    the world: class C (uploads, Fab, Mixamo, paid) and "unverified, from
 *    file metadata" only in a private world, class X and unknown never. A
 *    .bin goes in only as a part of an allowed model.
 * 2. Pre-check (`precheckModel`, same call): the glTF-Validator's approach of
 *    checking a file before loading it. Size per model and per world, node
 *    and mesh counts, vertex count, picture sizes, every buffer, view and
 *    accessor inside its bounds, node tree without loops, and uris: data:
 *    (counted in the file's size) or a relative file in the model's own
 *    folder that belongs to it; http(s), any other scheme and "../" are
 *    refused. A malformed file stops here with "this file looks damaged".
 * 3. Sandboxed import (`importCheckModels`): the allowed models alone, in a
 *    scratch project, through T-26c's launcher (runGodot kind "import": no
 *    network, the memory cap, a wall-clock timeout). An importer that
 *    crashes, hangs or produces nothing is killed in there, and the model is
 *    refused before the world's own import runs (which is also kind
 *    "import"); the world keeps running.
 *
 * Party worlds are private (members-only tickets, T-32a), so that is the
 * default; a caller that serves a build to non-members passes
 * `world: "public"`.
 */
import { createHash } from "node:crypto";
import { closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, readSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { parseSidecar, SIDECAR_SUFFIX } from "../../assets/catalog/sidecar.ts";
import { modelImages, readModel, type ReadModel } from "../../safety/src/gltf-meta.ts";
import { defaultLedger, type LicenceLedger } from "../../safety/src/ledger.ts";
import { godotEnv } from "./godot-env.ts";
import { runGodot } from "./run.ts";

export type WorldVisibility = "private" | "public";

/** 3D model files and their buffer files. */
export const MODEL_FILE = /\.(glb|gltf)$/i;
export const MODEL_PART = /\.bin$/i;
const PICTURE = /\.(png|jpe?g|webp)$/i;

export interface WorldModelLimits {
  /** One model with its .bin and picture files. */
  modelBytes: number;
  /** All models of one world. */
  worldBytes: number;
  nodes: number;
  meshes: number;
  /** Vertices per model (POSITION counts over every mesh primitive). */
  vertices: number;
  /** Longest side of any picture a model uses. */
  textureSize: number;
  /** Pictures per model. */
  images: number;
  /** Pixels over all of a model's pictures (4096x4096 is 16.8M). */
  texels: number;
  /** Bytes a model's accessors decode to, counted once per use (count x element size). */
  decodedBytes: number;
  /** Mesh primitives, and animation samplers plus channels, per model. */
  primitives: number;
  animationParts: number;
  /** The sandboxed import check. */
  importTimeoutMs: number;
  importMemoryMb: number;
}

const num = (v: string | undefined, d: number) => (v && /^\d+$/.test(v) && Number(v) > 0 ? Number(v) : d);
const MB = 1024 * 1024;

/** The limits, from the environment (BP_MODEL_*; see docs/features/assets.md) or the defaults. */
export function worldModelLimits(env: NodeJS.ProcessEnv = process.env): WorldModelLimits {
  return {
    modelBytes: num(env.BP_MODEL_MAX_MB, 25) * MB,
    worldBytes: num(env.BP_WORLD_MODELS_MAX_MB, 150) * MB,
    nodes: num(env.BP_MODEL_MAX_NODES, 5000),
    meshes: num(env.BP_MODEL_MAX_MESHES, 5000),
    vertices: num(env.BP_MODEL_MAX_VERTICES, 2_000_000),
    textureSize: num(env.BP_MODEL_MAX_TEXTURE, 4096),
    images: num(env.BP_MODEL_MAX_IMAGES, 64),
    texels: num(env.BP_MODEL_MAX_MEGAPIXELS, 64) * 1024 * 1024,
    decodedBytes: num(env.BP_MODEL_MAX_DECODED_MB, 256) * MB,
    primitives: num(env.BP_MODEL_MAX_PRIMITIVES, 10_000),
    animationParts: num(env.BP_MODEL_MAX_ANIMATION_PARTS, 20_000),
    importTimeoutMs: num(env.BP_MODEL_IMPORT_TIMEOUT_S, 120) * 1000,
    // T-26c's cap for import runs (DEFAULT_LIMITS.import.memoryMb).
    importMemoryMb: num(env.BP_MODEL_IMPORT_MEMORY_MB, 1024),
  };
}

export interface ModelIssue {
  /** The model (or .bin) the issue is about, relative to the game. */
  file: string;
  message: string;
  fix: string;
}

export interface WorldModel {
  file: string;
  /** Its .bin files and picture files (relative to the game). */
  parts: string[];
  images: string[];
  bytes: number;
  /** Where its licence came from. */
  licence: "sidecar" | "manifest" | "file-metadata" | "kit" | "private";
}

export interface WorldModelReport {
  /** Models that may go into the world. */
  models: WorldModel[];
  /** Every model and .bin file the world may hold. */
  allowed: Set<string>;
  issues: ModelIssue[];
}

/** Fixes, in T-52c's words. */
export const FIX = {
  damaged: "This file looks damaged: export it again as a GLB (glTF 2.0) file, or swap it for a free library model.",
  big: "Swap it for a smaller free library model, or a lower-detail version of this one.",
  swap: "Swap it for a free library model (the asset tools add its licence).",
  private: "Swap it for a free library model (the asset tools add its licence), or keep the game private: play it with your party and don't publish it.",
};

// --- the licence report (T-52c), loaded at run time ---------------------------------
//
// Loaded by a computed path so the packages that include this launcher (gamehost, livereload, engines, ...)
// don't type-check the safety package's model client and its SDKs; the shapes below are the parts we use.

interface ReportIssue {
  field: string;
  kind: "C" | "X" | "B" | "check";
  message: string;
  fix: string;
}
interface ReportModel {
  file: string;
  class: "A" | "B";
  from: "sidecar" | "manifest" | "file-metadata";
  verified: boolean;
  parts: string[];
}
interface LicenceApi {
  licenceReport(files: string[], read: (p: string) => Buffer | undefined, o?: { ledger?: unknown }): { issues: ReportIssue[]; models: ReportModel[]; notes: string[] };
  kitHashes(): Set<string>;
}
const SAFETY = new URL("../../safety/src/", import.meta.url).href;
const licenceApi: LicenceApi = {
  ...((await import(`${SAFETY}licence.ts`)) as Pick<LicenceApi, "licenceReport">),
  ...((await import(`${SAFETY}extract.ts`)) as Pick<LicenceApi, "kitHashes">),
};

// --- files -------------------------------------------------------------------------

/** Every file under a game folder (not .godot/ or .git at the root), relative, "/" separated. */
export function gameFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      if (dir === root && (ent.name === ".godot" || ent.name === ".git")) continue;
      const p = join(dir, ent.name);
      if (ent.isDirectory()) walk(p);
      else if (ent.isFile()) out.push(relative(root, p).split(sep).join("/"));
    }
  };
  walk(root);
  return out;
}

/** A path inside the game with ./ and ../ resolved; undefined when it climbs out. */
function normal(p: string): string | undefined {
  const out: string[] = [];
  for (const part of p.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (!out.length) return undefined;
      out.pop();
    } else out.push(part);
  }
  return out.join("/");
}

const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

// --- pictures ------------------------------------------------------------------------

/** Width and height of a PNG, JPEG or WebP; undefined for anything else (or a broken header). */
export function pictureSize(b: Buffer): { w: number; h: number } | undefined {
  if (b.length >= 24 && b.readUInt32BE(0) === 0x89504e47 && b.toString("latin1", 12, 16) === "IHDR") return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return undefined;
      const marker = b[i + 1]!;
      if (marker === 0xff) {
        i++;
        continue;
      }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        i += 2;
        continue;
      }
      const len = b.readUInt16BE(i + 2);
      if (len < 2) return undefined;
      // SOF0..SOF15, except DHT (c4), JPG (c8) and DAC (cc).
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) };
      i += 2 + len;
    }
    return undefined;
  }
  if (b.length >= 30 && b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") {
    const kind = b.toString("latin1", 12, 16);
    if (kind === "VP8X") return { w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3) };
    if (kind === "VP8 " && b.length >= 30) return { w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff };
    if (kind === "VP8L" && b.length >= 25) {
      const bits = b.readUInt32LE(21);
      return { w: 1 + (bits & 0x3fff), h: 1 + ((bits >> 14) & 0x3fff) };
    }
  }
  return undefined;
}

/** The first bytes of a file (enough for a picture header). */
function head(file: string, n = 1024 * 1024): Buffer {
  const fd = openSync(file, "r");
  try {
    const b = Buffer.alloc(n);
    return b.subarray(0, readSync(fd, b, 0, n, 0));
  } finally {
    closeSync(fd);
  }
}

// --- the pre-check -------------------------------------------------------------------

type Json = Record<string, unknown>;
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const obj = (v: unknown): Json => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {});
const int = (v: unknown): number | undefined => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : undefined);

const COMPONENT_BYTES: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const TYPE_COMPONENTS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
const DATA = /^data:[^,]*?(;base64)?,(.*)$/s;

function dataLength(uri: string): number | undefined {
  const m = DATA.exec(uri);
  if (!m) return undefined;
  try {
    return m[1] ? Buffer.from(m[2]!, "base64").length : Buffer.from(decodeURIComponent(m[2]!), "latin1").length;
  } catch {
    return undefined;
  }
}

export type Precheck = { ok: true; parts: string[]; images: string[]; bytes: number; vertices: number; nodes: number } | { ok: false; message: string; fix: string };

/**
 * Checks one .glb or .gltf before Godot may import it. `files` are the
 * game's files (relative); `dir` the game folder. Never throws.
 */
export function precheckModel(dir: string, file: string, files: Set<string>, limits: WorldModelLimits = worldModelLimits()): Precheck {
  const damaged = (why: string): Precheck => ({ ok: false, message: `"${file}" can't go into the world: ${why}.`, fix: FIX.damaged });
  const big = (why: string): Precheck => ({ ok: false, message: `"${file}" is too big for a live world: ${why}.`, fix: FIX.big });
  try {
    const size = statSync(join(dir, file)).size;
    if (size > limits.modelBytes) return big(`${mb(size)} (the most is ${mb(limits.modelBytes)} per model)`);
    const b = readFileSync(join(dir, file));
    const glb = /\.glb$/i.test(file);
    const magic = b.length >= 4 && b.toString("latin1", 0, 4) === "glTF";
    if (glb && !magic) return damaged("it doesn't start like a GLB file (bad magic number)");
    if (!glb && magic) return damaged("it is a GLB file named .gltf");
    const m = readModel(b);
    if (!m.ok) return damaged(m.reason);
    const j = m.json as unknown as Json;
    const folder = file.includes("/") ? file.slice(0, file.lastIndexOf("/") + 1) : "";

    // Counts (glTF-Validator style: before any data is touched).
    const nodes = arr(j.nodes);
    const meshes = arr(j.meshes);
    if (nodes.length > limits.nodes) return big(`${nodes.length.toLocaleString("en")} nodes (the most is ${limits.nodes.toLocaleString("en")})`);
    if (meshes.length > limits.meshes) return big(`${meshes.length.toLocaleString("en")} meshes (the most is ${limits.meshes.toLocaleString("en")})`);
    const images = arr(j.images);
    if (images.length > limits.images) return big(`${images.length} pictures (the most is ${limits.images})`);
    for (const k of ["accessors", "bufferViews", "buffers", "materials", "textures", "samplers", "animations", "skins", "cameras", "scenes"]) {
      if (arr(j[k]).length > 65_536) return big(`${arr(j[k]).length} ${k}`);
    }

    // Uris: data: (inside the file, so inside its size), else a relative file of this model's folder.
    const parts: string[] = [];
    const pictures: string[] = [];
    let bytes = size;
    const uriOf = (u: unknown, what: "buffer" | "picture"): { ok: true; path?: string } | { ok: false; why: string } => {
      if (u === undefined) return { ok: true };
      if (typeof u !== "string" || !u) return { ok: false, why: `a ${what} uri is not text` };
      if (u.startsWith("data:")) return dataLength(u) === undefined ? { ok: false, why: `a ${what} data: uri can't be decoded` } : { ok: true };
      if (/^[a-z][a-z0-9+.-]*:/i.test(u) || u.startsWith("//")) return { ok: false, why: `it loads a ${what} from ${u.slice(0, 60)} (models in a world may load only their own files)` };
      let dec: string;
      try {
        dec = decodeURIComponent(u);
      } catch {
        return { ok: false, why: `a ${what} uri has a broken % escape` };
      }
      if (/[\\?#\0]/.test(dec) || dec.startsWith("/")) return { ok: false, why: `a ${what} uri (${u.slice(0, 60)}) is not a plain relative file name` };
      const p = normal(folder + dec);
      if (p === undefined || !p.startsWith(folder) || dec.split("/").includes("..")) return { ok: false, why: `it loads ${u.slice(0, 60)}, outside its own folder` };
      if (!files.has(p)) return { ok: false, why: `it loads ${u.slice(0, 60)}, which isn't in the game` };
      if (what === "buffer" && !MODEL_PART.test(p)) return { ok: false, why: `its buffer ${u.slice(0, 60)} is not a .bin file` };
      if (what === "picture" && !PICTURE.test(p)) return { ok: false, why: `its picture ${u.slice(0, 60)} is not a PNG, JPEG or WebP file` };
      return { ok: true, path: p };
    };

    // Buffers: real lengths (GLB chunk, data: bytes or the .bin file).
    const bufLen: number[] = [];
    for (const [i, raw] of arr(j.buffers).entries()) {
      const bf = obj(raw);
      const declared = int(bf.byteLength);
      if (declared === undefined) return damaged(`buffer ${i} has no byte length`);
      let have: number | undefined;
      if (bf.uri === undefined) have = i === 0 ? m.bin?.length : undefined;
      else {
        const r = uriOf(bf.uri, "buffer");
        if (!r.ok) return damaged(r.why);
        if (r.path) {
          const s = statSync(join(dir, r.path)).size;
          if (!parts.includes(r.path)) {
            parts.push(r.path);
            bytes += s;
          }
          have = s;
        } else have = dataLength(bf.uri as string);
      }
      if (have === undefined) return damaged(`buffer ${i} has no data`);
      if (declared > have) return damaged(`buffer ${i} says ${declared} bytes but has ${have}`);
      bufLen.push(declared);
    }
    if (bytes > limits.modelBytes) return big(`${mb(bytes)} with its data files (the most is ${mb(limits.modelBytes)} per model)`);

    // Buffer views and accessors stay inside their data.
    const views = arr(j.bufferViews).map(obj);
    for (const [i, v] of views.entries()) {
      const buf = int(v.buffer);
      const off = int(v.byteOffset ?? 0);
      const len = int(v.byteLength);
      if (buf === undefined || buf >= bufLen.length || off === undefined || len === undefined || off + len > bufLen[buf]!) return damaged(`buffer view ${i} points past the end of its data`);
      if (v.byteStride !== undefined && (int(v.byteStride) === undefined || (v.byteStride as number) < 4 || (v.byteStride as number) > 252)) return damaged(`buffer view ${i} has a bad stride`);
    }
    const accessors = arr(j.accessors).map(obj);
    /** Does `count` items of `size` bytes from byteOffset `off` (stride `stride`) fit in view `vi`? */
    const fits = (vi: unknown, off: unknown, count: number, size: number, strided: boolean): boolean => {
      const k = int(vi);
      const v = k === undefined ? undefined : views[k];
      const o = int(off ?? 0);
      if (!v || o === undefined) return false;
      const stride = strided ? (int(v.byteStride) ?? size) : size;
      return o + stride * (count - 1) + size <= (v.byteLength as number);
    };
    let decoded = 0;
    for (const [i, a] of accessors.entries()) {
      const comp = COMPONENT_BYTES[a.componentType as number];
      const n = TYPE_COMPONENTS[a.type as string];
      const count = int(a.count);
      if (!comp || !n || count === undefined || count < 1) return damaged(`accessor ${i} has a bad type or count`);
      const elem = comp * n;
      // Every accessor decodes to count x element bytes, with or without data behind it (an accessor with no
      // buffer view is zeros, or sparse values): the total is capped, so a few bytes of JSON can't ask for gigabytes.
      decoded += count * elem;
      if (decoded > limits.decodedBytes) return big(`its accessors decode to more than ${mb(limits.decodedBytes)}`);
      if (a.bufferView !== undefined) {
        if (!fits(a.bufferView, a.byteOffset, count, elem, true)) return damaged(`accessor ${i} reads past the end of its buffer view`);
      } else if (a.sparse === undefined && count > limits.vertices) return damaged(`accessor ${i} has ${count} items and no data`);
      if (a.sparse !== undefined) {
        const sp = obj(a.sparse);
        const sc = int(sp.count);
        if (sc === undefined || sc < 1 || sc > count) return damaged(`accessor ${i} has a bad sparse count`);
        const ix = obj(sp.indices);
        const ixBytes = COMPONENT_BYTES[ix.componentType as number];
        if (![5121, 5123, 5125].includes(ix.componentType as number) || !ixBytes || !fits(ix.bufferView, ix.byteOffset, sc, ixBytes, false)) return damaged(`accessor ${i} has bad sparse indices`);
        const vals = obj(sp.values);
        if (!fits(vals.bufferView, vals.byteOffset, sc, elem, false)) return damaged(`accessor ${i} has bad sparse values`);
      }
    }
    const accessorOk = (ix: unknown) => int(ix) !== undefined && (ix as number) < accessors.length;
    // Godot decodes an accessor once per use (each primitive, target, sampler, skin), so uses count again.
    const accBytes = (ix: unknown) => {
      const a = accessors[ix as number]!;
      return (a.count as number) * COMPONENT_BYTES[a.componentType as number]! * TYPE_COMPONENTS[a.type as string]!;
    };
    let used = 0;
    const use = (ix: unknown): boolean => {
      used += accBytes(ix);
      return used <= limits.decodedBytes;
    };
    const tooMuch = () => big(`its accessors decode to more than ${mb(limits.decodedBytes)} (counted once per use)`);

    // Meshes: accessors exist; vertices counted.
    let vertices = 0;
    let primitives = 0;
    for (const [i, raw] of meshes.entries()) {
      const prims = arr(obj(raw).primitives);
      if (!prims.length) return damaged(`mesh ${i} has no primitives`);
      primitives += prims.length;
      if (primitives > limits.primitives) return big(`more than ${limits.primitives.toLocaleString("en")} mesh primitives`);
      for (const p of prims.map(obj)) {
        const attrs = obj(p.attributes);
        for (const ix of [...Object.values(attrs), ...(p.indices === undefined ? [] : [p.indices])]) {
          const k = int(ix);
          if (k === undefined || k >= accessors.length) return damaged(`mesh ${i} uses a missing accessor`);
          if (!use(k)) return tooMuch();
        }
        for (const t of arr(p.targets)) {
          for (const ix of Object.values(obj(t))) {
            if (!accessorOk(ix)) return damaged(`mesh ${i} uses a missing accessor`);
            if (!use(ix)) return tooMuch();
          }
          // Morph targets are vertices too.
          const tp = int(obj(t).POSITION);
          if (tp !== undefined) vertices += accessors[tp]!.count as number;
        }
        const pos = int(attrs.POSITION);
        if (pos !== undefined) vertices += accessors[pos]!.count as number;
      }
    }
    if (vertices > limits.vertices) return big(`${vertices.toLocaleString("en")} vertices (the most is ${limits.vertices.toLocaleString("en")})`);

    // Nodes: a tree (each node one parent at most, no loops), valid mesh and child indices.
    const parent = new Map<number, number>();
    for (const [i, raw] of nodes.entries()) {
      const n = obj(raw);
      if (n.mesh !== undefined && (int(n.mesh) === undefined || (n.mesh as number) >= meshes.length)) return damaged(`node ${i} uses a missing mesh`);
      for (const c of arr(n.children)) {
        const k = int(c);
        if (k === undefined || k >= nodes.length || k === i) return damaged(`node ${i} has a bad child`);
        if (parent.has(k)) return damaged(`node ${k} has two parents`);
        parent.set(k, i);
      }
    }
    for (let i = 0; i < nodes.length; i++) {
      let at: number | undefined = i;
      let steps = 0;
      while (at !== undefined && steps++ <= nodes.length) at = parent.get(at);
      if (at !== undefined) return damaged("its node tree loops back on itself");
    }
    let animationParts = 0;
    for (const [i, raw] of arr(j.animations).entries()) {
      const an = obj(raw);
      const samplers = arr(an.samplers).map(obj);
      animationParts += samplers.length + arr(an.channels).length;
      if (animationParts > limits.animationParts) return big(`more than ${limits.animationParts.toLocaleString("en")} animation samplers and channels`);
      for (const sm of samplers) {
        if (!accessorOk(sm.input) || !accessorOk(sm.output)) return damaged(`animation ${i} uses a missing accessor`);
        if (!use(sm.input) || !use(sm.output)) return tooMuch();
      }
      for (const ch of arr(an.channels).map(obj)) {
        const t = obj(ch.target);
        if (int(ch.sampler) === undefined || (ch.sampler as number) >= samplers.length || (t.node !== undefined && (int(t.node) === undefined || (t.node as number) >= nodes.length))) return damaged(`animation ${i} has a bad channel`);
      }
    }
    for (const [i, raw] of arr(j.skins).entries()) {
      const sk = obj(raw);
      if (sk.inverseBindMatrices !== undefined && !accessorOk(sk.inverseBindMatrices)) return damaged(`skin ${i} uses a missing accessor`);
      if (sk.inverseBindMatrices !== undefined && !use(sk.inverseBindMatrices)) return tooMuch();
      for (const jn of arr(sk.joints)) if (int(jn) === undefined || (jn as number) >= nodes.length) return damaged(`skin ${i} uses a missing node`);
    }
    for (const [i, raw] of arr(j.scenes).entries()) for (const r of arr(obj(raw).nodes)) if (int(r) === undefined || (r as number) >= nodes.length) return damaged(`scene ${i} uses a missing node`);

    // Pictures: uris checked, every picture a PNG, JPEG or WebP no bigger than the limit.
    for (const raw of images) {
      const im = obj(raw);
      if (im.uri === undefined) continue;
      const r = uriOf(im.uri, "picture");
      if (!r.ok) return damaged(r.why);
      if (r.path && !pictures.includes(r.path)) {
        pictures.push(r.path);
        bytes += statSync(join(dir, r.path)).size;
      }
    }
    if (bytes > limits.modelBytes) return big(`${mb(bytes)} with its pictures (the most is ${mb(limits.modelBytes)} per model)`);
    const readUri = (u: string): Buffer | undefined => {
      const p = normal(folder + u);
      return p && files.has(p) ? readFileSync(join(dir, p)) : undefined;
    };
    const sized: { name: string; b: Buffer }[] = [...modelImages(m as ReadModel, readUri).map((e) => ({ name: e.name, b: e.bytes })), ...pictures.map((p) => ({ name: p, b: head(join(dir, p)) }))];
    let texels = 0;
    for (const { name, b: pb } of sized) {
      const s = pictureSize(pb);
      if (!s) return damaged(`its picture "${name}" is not a PNG, JPEG or WebP we can read`);
      if (s.w > limits.textureSize || s.h > limits.textureSize) return big(`its picture "${name}" is ${s.w}x${s.h} (the most is ${limits.textureSize}x${limits.textureSize})`);
      texels += s.w * s.h;
      if (texels > limits.texels) return big(`its pictures add up to more than ${Math.round(limits.texels / 1024 / 1024)} megapixels`);
    }
    return { ok: true, parts, images: pictures, bytes, vertices, nodes: nodes.length };
  } catch (e) {
    return damaged(`it can't be read (${e instanceof Error ? e.message.slice(0, 80) : "bad data"})`);
  }
}

const mb = (n: number) => `${(n / MB).toFixed(n < 10 * MB ? 1 : 0)} MB`;

// --- licence + pre-check for a whole game ---------------------------------------------

export interface WorldModelOptions {
  /** Default "private": party worlds are members only. */
  world?: WorldVisibility;
  limits?: WorldModelLimits;
  /** The licence ledger (tests); default the process's (T-52c). */
  ledger?: LicenceLedger;
}

/**
 * Which models and .bin files of a game may go into a world, and why the
 * others may not. `files` are the game's files (default: walked from dir).
 */
export function worldModels(dir: string, files: string[] = gameFiles(dir), o: WorldModelOptions = {}): WorldModelReport {
  const world = o.world ?? "private";
  const limits = o.limits ?? worldModelLimits();
  const issues: ModelIssue[] = [];
  const models: WorldModel[] = [];
  const allowed = new Set<string>();
  const modelFiles = files.filter((f) => MODEL_FILE.test(f));
  const partFiles = files.filter((f) => MODEL_PART.test(f));
  if (!modelFiles.length && !partFiles.length) return { models, allowed, issues };
  const fileSet = new Set(files);

  // The T-52c licence report over the model files, their parts, the sidecars and the asset list.
  // Pictures too: a picture a model loads is judged like its .bin (ledger, upload lines, assets/uploads/).
  const subset = files.filter((f) => MODEL_FILE.test(f) || MODEL_PART.test(f) || PICTURE.test(f) || f.endsWith(".licence.json") || f === ".buildparty/assets.json");
  const read = (p: string) => (fileSet.has(p) ? readFileSync(join(dir, p)) : undefined);
  const report = licenceApi.licenceReport(subset, read, o.ledger ? { ledger: o.ledger } : {});
  let kits: Set<string> | undefined;
  const isKit = (f: string) => (kits ??= licenceApi.kitHashes()).has(sha(readFileSync(join(dir, f))));

  // Hashes that bind a part or picture to a licence: manifest lines, and valid sidecars (their own file, or a dependency).
  const manifestSha = new Set<string>();
  try {
    type L = { sha256?: unknown; licenceClass?: unknown; source?: unknown; file?: unknown; files?: unknown };
    const m = JSON.parse(read(".buildparty/assets.json")?.toString("utf8") ?? "{}") as { library?: L[] };
    const upload = (l: L) => [l.file, ...(Array.isArray(l.files) ? l.files : [])].some((x) => typeof x === "string" && x.toLowerCase().startsWith("assets/uploads/"));
    // Only lines of shareable classes bind (A or B; never C, an upload, or a line in assets/uploads/).
    for (const l of Array.isArray(m.library) ? m.library : []) {
      if (typeof l?.sha256 === "string" && (l.licenceClass === "A" || l.licenceClass === "B") && l.source !== "upload" && !upload(l)) manifestSha.add(l.sha256.toLowerCase());
    }
  } catch {
    // An unreadable asset list binds nothing (the licence report raises it).
  }
  const shaOf = (p: string) => sha(readFileSync(join(dir, p)));
  const sidecarOf = (p: string) => {
    const sc = fileSet.has(`${p}${SIDECAR_SUFFIX}`) ? parseSidecar(read(`${p}${SIDECAR_SUFFIX}`)?.toString("utf8")) : undefined;
    return sc && sc.sha256 === shaOf(p) ? sc : undefined;
  };
  function bound(p: string, model: string, from: string | undefined): boolean {
    const h = shaOf(p);
    if (from === "sidecar" && sidecarOf(model)?.dependencies?.some((d) => d.file === p && d.sha256 === h)) return true;
    const own = sidecarOf(p);
    if (own && own.class !== "C") return true;
    if (manifestSha.has(h)) return true;
    return (kits ??= licenceApi.kitHashes()).has(h);
  }

  let total = 0;
  for (const f of modelFiles) {
    const pre = precheckModel(dir, f, fileSet, limits);
    if (!pre.ok) {
      issues.push({ file: f, message: pre.message, fix: pre.fix });
      continue;
    }
    // Licence of the model and of each .bin it loads (a part can be an upload's bytes too).
    const own = [f, ...pre.parts];
    const blocking = report.issues.filter((i) => [...own, ...pre.images].includes(i.field));
    const accepted = report.models.find((x) => x.file === f);
    let licence: WorldModel["licence"] | undefined;
    const refuse = (message: string, fix: string) => issues.push({ file: f, message, fix });
    // Pictures it loads by uri: refused or private only by the ledger, like the model and its parts.
    const ledger = o.ledger ?? defaultLedger();
    const picRec = pre.images.map((p) => ({ p, rec: ledger.lookup(sha(readFileSync(join(dir, p)))) })).filter((x) => x.rec);
    const picX = picRec.find((x) => x.rec!.class === "X");
    if (picX) {
      refuse(`"${f}" loads "${picX.p}", the same file as ${picX.rec!.why} ("${picX.rec!.name}"), which has a licence we can't share, so it can't go into the world.`, FIX.swap);
      continue;
    }
    const hard = blocking.find((i) => i.kind !== "C");
    if (hard) {
      refuse(`${hard.message.replace(/\s*\.?$/, "")}, so it can't go into the world.`, hard.kind === "check" ? FIX.damaged : hard.fix || FIX.swap);
      continue;
    }
    // The model's licence covers its .bin and picture files only when they are bound by hash too:
    // listed in its sidecar's dependencies, their own sidecar, a manifest line, or our kits.
    const unbound = [...pre.parts, ...pre.images].filter((p) => !bound(p, f, accepted?.from));
    if (blocking.length || picRec.length) {
      if (world === "public") {
        const why = blocking[0]?.message ?? `"${f}" loads "${picRec[0]!.p}", the same file as ${picRec[0]!.rec!.why} ("${picRec[0]!.rec!.name}"), so it is private only`;
        refuse(`${why.replace(/\s*\.?$/, "")}. This world is public, so it can't use it.`, FIX.private);
        continue;
      }
      licence = "private";
    } else if (accepted) {
      if ((!accepted.verified || unbound.length) && world === "public") {
        const what = !accepted.verified
          ? `is ${accepted.class === "A" ? "CC0" : "credited"} only by its own file metadata (unverified: no library record or licence file vouches for it)`
          : `loads ${unbound.map((p) => `"${p}"`).join(", ")}, which no licence record binds by hash (changed since import, or not from the library)`;
        refuse(`"${f}" ${what}, and this world is public.`, FIX.private);
        continue;
      }
      licence = accepted.from;
    } else if (isKit(f) && unbound.length === 0) {
      licence = "kit";
    } else if (isKit(f) && world === "private") {
      licence = "private";
    } else {
      refuse(`"${f}" is a 3D model with no licence we can find (no library record, no licence file), so it can't go into the world.`, FIX.swap);
      continue;
    }
    if (total + pre.bytes > limits.worldBytes) {
      refuse(`"${f}" would take this world's models past ${mb(limits.worldBytes)} (they are ${mb(total)} without it).`, "Remove a model the game no longer uses, or swap big models for lower-detail ones.");
      continue;
    }
    total += pre.bytes;
    models.push({ file: f, parts: pre.parts, images: pre.images, bytes: pre.bytes, licence });
    for (const p of own) allowed.add(p);
  }
  for (const b of partFiles) {
    if (allowed.has(b) || issues.some((i) => i.file === b)) continue;
    issues.push({ file: b, message: `"${b}" is model data that no allowed model in the game loads, so it can't go into the world.`, fix: "Delete it, or import the model it belongs to from the library." });
  }
  return { models, allowed, issues };
}

/** One issue as people read it (message, then fix). */
export const issueText = (i: ModelIssue) => `${i.message} ${i.fix}`;

// --- the sandboxed import check ---------------------------------------------------------

const imported = new Map<string, true>();

/** Key of one model's bytes (with its parts and pictures), for the import check cache. */
function modelKey(dir: string, m: WorldModel): string {
  const h = createHash("sha256");
  h.update(importerDefaults(dir));
  for (const f of [m.file, ...m.parts, ...m.images, ...importOf(dir, m.file)]) h.update(f).update("\0").update(readFileSync(join(dir, f))).update("\0");
  return h.digest("hex");
}

export interface ImportCheck {
  ok: boolean;
  issues: ModelIssue[];
  /** Models Godot imported in this call (not from the cache). */
  checked: string[];
}

export interface ImportCheckOptions extends WorldModelOptions {
  /** Where to make the scratch project (tests). */
  tmpRoot?: string;
  log?: (line: string) => void;
}

/**
 * The world's models (licence and pre-check first, see worldModels), each
 * imported by Godot in a scratch project inside T-26c's sandbox. A model
 * whose import crashes, runs out of time or memory, or writes no imported
 * scene is refused. Models imported before (same bytes) are not imported
 * again. Without Godot only the first two steps run.
 */
export async function importCheckModels(godot: string | undefined, dir: string, o: ImportCheckOptions = {}): Promise<ImportCheck> {
  const report = worldModels(dir, gameFiles(dir), o);
  const issues = [...report.issues];
  const checked: string[] = [];
  if (!godot || !report.models.length) return { ok: !issues.length, issues, checked };
  const limits = o.limits ?? worldModelLimits();
  const todo = report.models.map((m) => ({ m, key: modelKey(dir, m) })).filter((x) => !imported.has(x.key));
  if (!todo.length) return { ok: !issues.length, issues, checked };

  const runOnce = async (batch: typeof todo): Promise<{ failed: Map<string, string>; crashed?: string }> => {
    const scratch = mkdtempSync(join(o.tmpRoot ?? tmpdir(), "bp-model-check-"));
    const genv = godotEnv({}, { templates: false, tmpRoot: o.tmpRoot });
    try {
      writeFileSync(join(scratch, "project.godot"), `config_version=5\n\n[application]\n\nconfig/name="bp-model-check"\n${importerDefaults(dir)}`);
      for (const { m } of batch) {
        // With the game's own .import (it passed importRunsCode): Godot imports the check copy with the same options.
        for (const f of [m.file, ...m.parts, ...m.images, ...importOf(dir, m.file), ...m.images.flatMap((p) => importOf(dir, p))]) {
          mkdirSync(dirname(join(scratch, f)), { recursive: true });
          copyFileSync(join(dir, f), join(scratch, f));
        }
      }
      embedModelTextures(scratch, batch.map((x) => x.m.file));
      const child = runGodot("import", godot, ["--headless", "--path", scratch, "--import"], {
        env: genv.env,
        limits: { timeoutMs: limits.importTimeoutMs, memoryMb: limits.importMemoryMb },
        log: o.log,
      });
      let tail = "";
      const keep = (d: Buffer) => (tail = (tail + d.toString("utf8")).slice(-4000));
      child.stdout.on("data", keep);
      child.stderr.on("data", keep);
      await new Promise<void>((res) => {
        child.once("close", () => res());
        child.once("error", () => res());
      });
      const crashed = child.killedBy ? `was stopped (${child.killedBy})` : child.signalCode ? `crashed (${child.signalCode})` : child.exitCode !== 0 ? `failed (exit ${child.exitCode})` : undefined;
      const failed = new Map<string, string>();
      for (const { m } of batch) {
        const dest = importedFiles(join(scratch, `${m.file}.import`));
        if (crashed) failed.set(m.file, crashed);
        else if (!dest.length || dest.some((d) => !existsSync(join(scratch, d)) || statSync(join(scratch, d)).size === 0)) failed.set(m.file, "produced no scene from it");
      }
      if (failed.size) o.log?.(`model import check: ${[...failed].map(([f, w]) => `${f} ${w}`).join("; ")}\n${tail.split("\n").slice(-8).join("\n")}`);
      return { failed, crashed };
    } finally {
      genv.dispose();
      rmSync(scratch, { recursive: true, force: true });
    }
  };

  let r = await runOnce(todo);
  // A crash takes the whole batch down: try each model alone to find the one that did it.
  if (r.crashed && todo.length > 1) {
    const failed = new Map<string, string>();
    for (const one of todo) for (const [f, w] of (await runOnce([one])).failed) failed.set(f, w);
    r = { failed };
  }
  for (const { m, key } of todo) {
    const why = r.failed.get(m.file);
    if (why) issues.push({ file: m.file, message: `"${m.file}" can't go into the world: Godot's importer ${why} on it (inside the sandbox; the world was not touched).`, fix: FIX.damaged });
    else {
      imported.set(key, true);
      checked.push(m.file);
    }
  }
  return { ok: !issues.length, issues, checked };
}

/** The game's [importer_defaults] section (import options without a .import file), for the check copy. */
function importerDefaults(dir: string): string {
  const text = existsSync(join(dir, "project.godot")) ? readFileSync(join(dir, "project.godot"), "utf8") : "";
  const m = /^\[importer_defaults\][^\n]*\n([\s\S]*?)(?=^\[|(?![\s\S]))/m.exec(text);
  return m ? `\n[importer_defaults]\n\n${m[1]!.trimEnd()}\n` : "";
}

/**
 * Godot's default for glTF pictures (gltf/embedded_image_handling=1)
 * writes each embedded picture next to the model as a loose PNG: a copy of
 * a licensed (maybe private-only) texture that no licence record knows.
 * Before any import of a party game, every model's .import says 3 (keep
 * the pictures inside the imported scene, uncompressed). Returns the
 * .import files it wrote.
 */
export function embedModelTextures(dir: string, models: string[] = gameFiles(dir).filter((f) => MODEL_FILE.test(f))): string[] {
  const out: string[] = [];
  for (const f of models) {
    const p = join(dir, `${f}.import`);
    const old = existsSync(p) ? readFileSync(p, "utf8") : undefined;
    let next: string;
    if (old === undefined) next = '[remap]\n\nimporter="scene"\n\n[params]\n\ngltf/embedded_image_handling=3\n';
    else if (/^[ \t]*gltf\/embedded_image_handling[ \t]*=.*$/m.test(old)) next = old.replace(/^[ \t]*gltf\/embedded_image_handling[ \t]*=.*$/m, "gltf/embedded_image_handling=3");
    else if (/^\[params\]\s*$/m.test(old)) next = old.replace(/^\[params\]\s*$/m, "[params]\n\ngltf/embedded_image_handling=3");
    else next = `${old.trimEnd()}\n\n[params]\n\ngltf/embedded_image_handling=3\n`;
    if (next !== old) {
      writeFileSync(p, next);
      out.push(`${f}.import`);
    }
  }
  return out;
}

/** The model's own .import file, when the game has one. */
const importOf = (dir: string, file: string) => (existsSync(join(dir, `${file}.import`)) ? [`${file}.import`] : []);

/** Tests: forget which models were imported. */
export function resetImportCache(): void {
  imported.clear();
}

/** The res:// files an .import says it wrote (dest_files), as paths in the project. */
function importedFiles(importFile: string): string[] {
  if (!existsSync(importFile)) return [];
  const text = readFileSync(importFile, "utf8");
  if (/^\s*valid\s*=\s*false/m.test(text)) return [];
  const m = /^\s*dest_files\s*=\s*\[([^\]]*)\]/m.exec(text);
  if (!m) return [];
  return [...m[1]!.matchAll(/"res:\/\/([^"]+)"/g)].map((x) => x[1]!).filter((p) => !p.split("/").includes(".."));
}
