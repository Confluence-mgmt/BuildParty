// What a publish check reads from a game version: the recipe, in-game strings
// from scenes and scripts, and the images. Files byte-identical to our own kit
// files are skipped (they are ours and already fine), which keeps a kit game's
// check small.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { ImageMime } from "./classifier.ts";
import { modelImages, readModel } from "./gltf-meta.ts";
import { REPO_ROOT } from "./policy.ts";

export const sha256 = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");

/** Folders whose files are known-safe when a game holds an exact copy (our Godot and Roblox kits, vendored templates). */
export const KNOWN_ROOTS = ["games/_kits", "games/_roblox", "games/_shared", "vendor"];

let kitCache: Set<string> | undefined;
/** SHA-256 of every file under the kit folders (computed once). */
export function kitHashes(root = REPO_ROOT): Set<string> {
  if (kitCache && root === REPO_ROOT) return kitCache;
  const out = new Set<string>();
  const walk = (dir: string) => {
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      return;
    }
    for (const n of names) {
      if (n === ".godot" || n === ".git" || n === "node_modules") continue;
      const p = join(dir, n);
      const s = statSync(p);
      if (s.isDirectory()) walk(p);
      else if (s.size <= 20 * 1024 * 1024) out.add(sha256(readFileSync(p)));
    }
  };
  for (const r of KNOWN_ROOTS) walk(join(root, r));
  if (root === REPO_ROOT) kitCache = out;
  return out;
}

function unescape(s: string): string {
  return s.replace(/\\n/g, "\n").replace(/\\t/g, " ").replace(/\\(["'\\])/g, "$1");
}

/**
 * A string a player could read. No upper length limit (long text is split
 * later; the publish's character cap blocks, never skips). Dropped: no
 * letters, or a res://, user://, uid:// or web address. Everything else is
 * kept, plain file paths included (cheap to read, and any shape rule is a
 * way to hide words): players can see them.
 */
export function readable(s: string): boolean {
  const t = s.trim();
  if (t.length < 2) return false;
  if (!/\p{L}/u.test(t)) return false;
  if (/^(res|user|uid|http|https|file):\/\//.test(t)) return false;
  return true;
}

/** The string, plus a copy with _ . - between words as spaces ("Sponge_Bob" also as "Sponge Bob"), so word checks match. */
export function variants(s: string): string[] {
  const spaced = s.replace(/[_./-]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2");
  return spaced !== s ? [s, spaced] : [s];
}

/** Every quoted string in a Godot text file (scenes, resources, project.godot, cfg), multi-line ones too. */
export function quotedStrings(src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/"((?:[^"\\]|\\.)*)"/g)) {
    const v = unescape(m[1]!);
    if (readable(v)) out.push(v);
  }
  return out;
}

/** Player-facing strings in a scene or resource file (every string value). */
export const sceneStrings = quotedStrings;

/** String literals in a GDScript file: triple-quoted, then single-line; full-line comments dropped. */
export function scriptStrings(src: string): string[] {
  const out: string[] = [];
  let rest = src.replace(/("""|''')([\s\S]*?)\1/g, (_m, _q, body: string) => {
    if (readable(body)) out.push(body);
    return '""';
  });
  rest = rest
    .split("\n")
    .map((l) => l.replace(/^\s*#.*$/, ""))
    .join("\n");
  for (const m of rest.matchAll(/"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'/g)) {
    const v = unescape(m[1] ?? m[2] ?? "");
    if (readable(v)) out.push(v);
  }
  return out;
}

/** Text inside an SVG's <text>, <title> and <desc>. */
export function svgStrings(src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/<(text|tspan|title|desc)\b[^>]*>([^<]*)</g)) if (readable(m[2]!)) out.push(m[2]!.trim());
  return out;
}

/** Every string value in a JSON document. */
export function jsonStrings(src: string): string[] {
  const out: string[] = [];
  const walk = (v: unknown) => {
    if (typeof v === "string") {
      if (readable(v)) out.push(v);
    } else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  try {
    walk(JSON.parse(src));
  } catch {
    if (readable(src)) out.push(src);
  }
  return out;
}

export function imageMime(b: Buffer): ImageMime | undefined {
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 6 && /^GIF8[79]a$/.test(b.subarray(0, 6).toString("latin1"))) return "image/gif";
  if (b.length >= 12 && b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  return undefined;
}

export const IMAGE_EXT = /\.(png|jpe?g|gif|webp)$/i;
/** Pictures, models and binary resources the checks can't read: blocked unless they are exact kit copies. */
export const UNCHECKABLE_EXT = /\.(svg|bmp|tga|tiff?|exr|hdr|dds|ktx2?|psd|ico|avif|heic|scn|res|glb|gltf|fbx|blend|obj|dae|translation)$/i;
/** Text the game can show: read everywhere in the game. */
const GODOT_TEXT = /(\.(tscn|tres|cfg|ini)|(^|\/)project\.godot)$/i;
const SKIP_DIR = /(^|\/)(\.godot|\.git)\//;
/** Sound and fonts: no pictures or text a player reads from the file itself. */
const SOUND_FONT = /\.(ogg|oga|wav|mp3|flac|ttf|otf|woff2?)$/i;

export interface Extracted {
  texts: { where: string; text: string }[];
  images: { where: string; bytes: Buffer }[];
  /** Files the check can't read (binary scenes, unsupported picture formats, broken images). */
  unreadable: string[];
  /** Files skipped because they are exact copies of kit files. */
  kitFiles: number;
}

export interface Source {
  files: string[];
  read(path: string): Buffer | undefined;
}

/**
 * 3D models the licence check let through (T-52c), and the files they load
 * (a .gltf's .bin). Their embedded pictures and licence text are checked like
 * any other; the mesh itself can't be.
 */
export interface ModelFiles {
  models: Set<string>;
  parts: Set<string>;
}

/** Recipe files first, then scenes and scripts, then style frames and other images. */
export function extract(src: Source, known: Set<string>, allowed: ModelFiles = { models: new Set(), parts: new Set() }): Extracted {
  const out: Extracted = { texts: [], images: [], unreadable: [], kitFiles: 0 };
  const embedded = new Set<string>();
  const files = [...src.files].filter((f) => !SKIP_DIR.test(f)).sort((a, b) => order(a) - order(b) || a.localeCompare(b));
  for (const f of files) {
    const b = src.read(f);
    if (!b) continue;
    if (known.has(sha256(b))) {
      out.kitFiles++;
      continue;
    }
    if (allowed.models.has(f)) {
      const m = readModel(b);
      if (!m.ok) {
        out.unreadable.push(f);
        continue;
      }
      // Every picture the model carries (GLB chunk, data: uris, its .bin), checked like any picture;
      // the same texture in many models (a Kenney colormap) is checked once.
      const dir = f.includes("/") ? f.slice(0, f.lastIndexOf("/") + 1) : "";
      const readUri = (u: string) => {
        const p = inGame(dir + u);
        return p ? src.read(p) : undefined;
      };
      for (const im of modelImages(m, readUri)) {
        const h = sha256(im.bytes);
        if (im.bytes.length && (embedded.has(h) || known.has(h))) continue;
        embedded.add(h);
        out.images.push({ where: `${f} (${im.name})`, bytes: im.bytes });
      }
      const words = [m.meta.title, m.meta.author, m.meta.copyright, m.meta.license].filter(Boolean).join("\n");
      if (words.trim()) out.texts.push({ where: f, text: words });
      continue;
    }
    // A model's buffer file is skipped only when it is a .bin, never loaded as a picture, and its bytes are
    // neither a picture nor text: a buffer uri pointing at a script, a .tga, a .res or a KTX2 is read as usual.
    if (allowed.parts.has(f) && /\.bin$/i.test(f) && !imageMime(b) && utf8(b) === undefined) continue;
    // Pictures by their bytes, whatever the extension (a PNG renamed .dat is still a picture).
    if (imageMime(b)) {
      embedded.add(sha256(b));
      out.images.push({ where: f, bytes: b });
      continue;
    }
    if (IMAGE_EXT.test(f) || UNCHECKABLE_EXT.test(f)) {
      out.unreadable.push(f);
      continue;
    }
    const s = utf8(b);
    // Sounds and fonts are skipped only when their bytes are neither a picture nor text (renaming doesn't hide anything).
    if (s === undefined && SOUND_FONT.test(f) && soundOrFont(b)) continue;
    if (s === undefined) {
      // Unknown binary: fail closed.
      out.unreadable.push(f);
      continue;
    }
    const kind = GODOT_TEXT.test(f) ? "godot" : /\.(gd|cs|gdshader)$/i.test(f) ? "gd" : /\.json$/i.test(f) ? "json" : "plain";
    const strings = kind === "godot" ? quotedStrings(s) : kind === "gd" ? scriptStrings(s) : kind === "json" ? jsonStrings(s) : readable(s) ? [s] : [];
    const joined = [...new Set(strings.flatMap(variants))].join("\n");
    if (joined.trim()) out.texts.push({ where: f, text: joined });
  }
  return out;
}

/** A path inside the game, with ./ and ../ resolved; undefined when it leaves the game. */
function inGame(p: string): string | undefined {
  const out: string[] = [];
  for (const part of p.replace(/\\/g, "/").split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (!out.length) return undefined;
      out.pop();
    } else out.push(part);
  }
  return out.join("/");
}

/** True when the bytes start like a real sound or font file (Ogg, WAV, MP3, FLAC, TrueType, OpenType, WOFF). */
export function soundOrFont(b: Buffer): boolean {
  const head = b.subarray(0, 4).toString("latin1");
  if (["OggS", "fLaC", "OTTO", "true", "ttcf", "wOFF", "wOF2"].includes(head)) return true;
  if (head === "RIFF" && b.subarray(8, 12).toString("latin1") === "WAVE") return true;
  if (b.subarray(0, 3).toString("latin1") === "ID3") return true;
  if (b.length >= 2 && b[0] === 0xff && (b[1]! & 0xe0) === 0xe0) return true;
  return b.length >= 4 && b[0] === 0 && b[1] === 1 && b[2] === 0 && b[3] === 0;
}

const decoder = new TextDecoder("utf-8", { fatal: true });
/** The text when the bytes are UTF-8 with no NUL, else undefined. */
function utf8(b: Buffer): string | undefined {
  if (b.includes(0)) return undefined;
  try {
    return decoder.decode(b);
  } catch {
    return undefined;
  }
}

/** Recipe first (it says what the game is), style frames before other art. */
function order(f: string): number {
  if (f === ".buildparty/GameSoul.md") return 0;
  if (f.startsWith(".buildparty/") && f.endsWith(".md")) return 1;
  if (f.startsWith(".buildparty/style-frames/")) return 2;
  if (f.startsWith(".buildparty/")) return 3;
  if (/\.(tscn|tres)$/i.test(f)) return 4;
  if (/\.gd$/i.test(f)) return 5;
  return 6;
}
