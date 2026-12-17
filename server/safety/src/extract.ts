// What a publish check reads from a game version: the recipe, in-game strings
// from scenes and scripts, and the images. Files byte-identical to our own kit
// files are skipped (they are ours and already fine), which keeps a kit game's
// check small.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { ImageMime } from "./classifier.ts";
import { REPO_ROOT } from "./policy.ts";

export const sha256 = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");

/** Folders whose files are known-safe when a game holds an exact copy. */
export const KNOWN_ROOTS = ["games/_kits", "games/_shared"];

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

const SCENE_PROP = /^\s*(text|title|placeholder_text|tooltip_text|dialog_text|bbcode_text|window_title)\s*=\s*"((?:[^"\\]|\\.)*)"\s*$/;
const GD_STRING = /"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'/g;

function unescape(s: string): string {
  return s.replace(/\\n/g, "\n").replace(/\\t/g, " ").replace(/\\(["'\\])/g, "$1");
}

/** A string a player could read: has letters, is not a path, node name, signal or format code. */
export function readable(s: string): boolean {
  const t = s.trim();
  if (t.length < 2 || t.length > 2000) return false;
  if (!/\p{L}/u.test(t)) return false;
  if (/^(res|user|uid|http|https):\/\//.test(t)) return false;
  // Single identifier-like tokens (node paths, actions, groups, signals, keys).
  if (!/\s/.test(t) && /^[\w./:%#@$-]+$/.test(t)) return false;
  return true;
}

/** Player-facing strings in a scene or resource file. */
export function sceneStrings(src: string): string[] {
  const out: string[] = [];
  for (const line of src.split("\n")) {
    const m = SCENE_PROP.exec(line);
    if (m && readable(unescape(m[2]!))) out.push(unescape(m[2]!));
  }
  return out;
}

/** Player-facing string literals in a GDScript file (comments dropped). */
export function scriptStrings(src: string): string[] {
  const out: string[] = [];
  for (const raw of src.split("\n")) {
    // Drop a trailing comment that is not inside a string (good enough for literals).
    const line = raw.replace(/^\s*#.*$/, "");
    for (const m of line.matchAll(GD_STRING)) {
      const s = unescape(m[1] ?? m[2] ?? "");
      if (readable(s)) out.push(s);
    }
  }
  return out;
}

/** Text inside an SVG's <text>, <title> and <desc>. */
export function svgStrings(src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/<(text|tspan|title|desc)\b[^>]*>([^<]*)</g)) if (readable(m[2]!)) out.push(m[2]!.trim());
  return out;
}

/** Every string value in a JSON document (keys too short to matter are skipped). */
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
const SKIP_DIR = /(^|\/)(\.godot|\.git|\.import|node_modules|addons\/gut)\//;

export interface Extracted {
  texts: { where: string; text: string }[];
  images: { where: string; bytes: Buffer }[];
  /** Image files whose content is not a picture we can check. */
  unreadable: string[];
  /** Files skipped because they are exact copies of kit files. */
  kitFiles: number;
}

export interface Source {
  files: string[];
  read(path: string): Buffer | undefined;
}

/** Recipe files first, then scenes and scripts, then style frames and other images. */
export function extract(src: Source, known: Set<string>): Extracted {
  const out: Extracted = { texts: [], images: [], unreadable: [], kitFiles: 0 };
  const files = [...src.files].filter((f) => !SKIP_DIR.test(f) && !f.endsWith(".import")).sort((a, b) => order(a) - order(b) || a.localeCompare(b));
  for (const f of files) {
    const isText = /\.(tscn|tres|gd|svg|md|json|txt|cfg)$/i.test(f) && (f.startsWith(".buildparty/") || /\.(tscn|tres|gd|svg)$/i.test(f) || /\.txt$/i.test(f));
    const isImage = IMAGE_EXT.test(f);
    if (!isText && !isImage) continue;
    const b = src.read(f);
    if (!b) continue;
    if (known.has(sha256(b))) {
      out.kitFiles++;
      continue;
    }
    if (isImage) {
      if (imageMime(b)) out.images.push({ where: f, bytes: b });
      else out.unreadable.push(f);
      continue;
    }
    const s = b.toString("utf8");
    let strings: string[];
    if (/\.(tscn|tres)$/i.test(f)) strings = sceneStrings(s);
    else if (/\.gd$/i.test(f)) strings = scriptStrings(s);
    else if (/\.svg$/i.test(f)) strings = svgStrings(s);
    else if (/\.json$/i.test(f)) strings = jsonStrings(s);
    else strings = readable(s) ? [s] : [];
    const joined = [...new Set(strings)].join("\n");
    if (joined.trim()) out.texts.push({ where: f, text: joined });
  }
  return out;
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
