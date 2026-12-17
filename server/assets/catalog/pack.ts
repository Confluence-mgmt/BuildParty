// Turns one pack (its files in memory, from a zip or a folder) into asset
// cards and stores the files. Used by the Kenney, Quaternius and community
// sources, which all ship packs: a licence file at the root, then models,
// sprites, sounds and fonts in folders, often the same model in several
// formats, previews beside them.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { unzipSync } from "fflate";
import sharp from "sharp";
import type { ObjectStore } from "../../gamestore/src/objects.ts";
import { sha256 } from "./fetcher.ts";
import { externalUris, gltfJson, triangles } from "./gltf.ts";
import { classifyLicence, creditLine } from "./licence.ts";
import type { AssetCard, CardFile, CatalogKind, SheetInfo, SourceId } from "./types.ts";

export type PackFiles = Map<string, Buffer>;

/** Best first: what Godot imports most faithfully. */
export const FORMAT_ORDER = ["glb", "gltf", "fbx", "obj", "png", "webp", "jpg", "ogg", "wav", "mp3", "ttf", "otf"];
const KIND_OF: Record<string, CatalogKind> = { glb: "3d", gltf: "3d", fbx: "3d", obj: "3d", png: "2d", webp: "2d", jpg: "2d", ogg: "audio", wav: "audio", mp3: "audio", ttf: "font", otf: "font" };
const LICENCE_FILE = /(^|\/)(licen[cs]e|copying)[^/]*\.(txt|md)$|(^|\/)(licen[cs]e|copying)$/i;
const PREVIEW = /(^|\/)(previews?|thumbnails?|screenshots?)(\/|\.)|(^|\/)(preview|sample|cover|thumbnail)[^/]*\.(png|jpe?g|webp)$/i;
const STOP = new Set(["the", "and", "of", "a", "format", "formats", "glb", "gltf", "fbx", "obj", "png", "ogg", "wav", "mp3", "files", "models", "model", "assets", "pack", "kenney", "quaternius", "default", "1k", "2k"]);

export function slug(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Words from a path or name, for tags: "Models/GLB format/chest-wood.glb" -> chest, wood. */
export function words(s: string): string[] {
  return s
    .replace(/\.[a-z0-9]+$/i, "")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter((w) => w.length > 1 && !STOP.has(w) && !/^\d+$/.test(w));
}

export function readZip(bytes: Buffer): PackFiles {
  const out: PackFiles = new Map();
  for (const [name, data] of Object.entries(unzipSync(new Uint8Array(bytes)))) {
    if (name.endsWith("/") || name.startsWith("__MACOSX/") || /(^|\/)\.[^/]+$/.test(name)) continue;
    if (name.startsWith("/") || name.split("/").includes("..")) throw new Error(`zip entry escapes the pack: ${name}`);
    out.set(name, Buffer.from(data));
  }
  return stripCommonRoot(out);
}

export function readDir(dir: string): PackFiles {
  const out: PackFiles = new Map();
  const walk = (d: string) => {
    for (const n of readdirSync(d).sort()) {
      const abs = join(d, n);
      if (n.startsWith(".")) continue;
      if (statSync(abs).isDirectory()) walk(abs);
      else out.set(relative(dir, abs).split(sep).join("/"), readFileSync(abs));
    }
  };
  walk(dir);
  return out;
}

/** Zips often wrap everything in one folder; drop it so paths start at the pack root. */
function stripCommonRoot(files: PackFiles): PackFiles {
  const tops = new Set([...files.keys()].map((k) => k.split("/")[0]));
  if (tops.size !== 1 || [...files.keys()].some((k) => !k.includes("/"))) return files;
  const root = [...tops][0] + "/";
  return new Map([...files].map(([k, v]) => [k.slice(root.length), v]));
}

export interface PackMeta {
  source: SourceId;
  pack: string;
  title: string;
  pageUrl: string;
  /** Who to credit; missing = only an "Author:" line in the licence file names one. */
  author?: string;
  /** Licence words from the source's config; the pack's own licence files win when present. */
  licence?: string;
  styleTags?: string[];
  /** Kind for loose images: "2d" (sprites, default) or "texture". */
  imageKind?: "2d" | "texture";
  /** The source's own rule for credit (shown even for CC0). */
  attribution?: string;
}

export interface PackResult {
  cards: AssetCard[];
  refused?: string;
}

/** Folders that only sort formats (Kenney: "Models/GLB format", Quaternius: "glTF", "FBX"). */
const FORMAT_DIR = /^(models?|(glb|gltf|fbx|obj|blend|png|ogg|wav|mp3)( ?format)?|.* format)( ?\(.*\))?$/i;

const ext = (p: string) => p.split(".").pop()!.toLowerCase();

/** Cards for every asset in the pack, files put in the store; or the reason the pack is refused. */
export async function indexPack(files: PackFiles, meta: PackMeta, store: ObjectStore): Promise<PackResult> {
  // Every licence file counts: one that refuses, or two that disagree, refuse the pack.
  const licPaths = [...files.keys()].filter((p) => LICENCE_FILE.test(p)).sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b));
  const texts = licPaths.length ? licPaths.map((p) => files.get(p)!.toString("utf8")) : [meta.licence];
  const authorOf = (t: string | undefined) => (t?.match(/^\s*author:\s*(.+)$/im)?.[1] ?? meta.author ?? "").trim();
  const all = texts.map((t) => classifyLicence({ licence: t, author: authorOf(t) }));
  const bad = all.findIndex((c) => c.class === "X");
  if (bad >= 0) return { cards: [], refused: `${licPaths[bad] ?? "licence"}: ${all[bad].reason}` };
  if (new Set(all.map((c) => `${c.class} ${c.spdx}`)).size > 1) return { cards: [], refused: `licence files disagree (${licPaths.join(", ")}): split the pack` };
  const lic = all[0] as ReturnType<typeof classifyLicence> & { class: "A" | "B" | "C" };
  const author = authorOf(texts[0]) || "unknown";

  const prefix = `catalog/files/${meta.source}/${meta.pack}`;
  const keyFor = (p: string) => `${prefix}/${p.split("/").map((s) => s.replace(/[^A-Za-z0-9._-]+/g, "_")).join("/")}`;
  const stored = new Map<string, CardFile>();
  const putFile = async (p: string, format: string, dependency = false): Promise<CardFile> => {
    const b = files.get(p)!;
    const f: CardFile = { path: p, key: keyFor(p), sha256: sha256(b), bytes: b.length, format, ...(dependency ? { dependency } : {}) };
    if (!stored.has(p)) await store.put(f.key, b);
    stored.set(p, f);
    return f;
  };

  // glTF dependencies and sheet sidecars are part of another asset, not assets.
  const deps = new Map<string, string[]>();
  for (const p of files.keys())
    if (ext(p) === "gltf") {
      const j = gltfJson(files.get(p)!);
      const dir = p.includes("/") ? p.slice(0, p.lastIndexOf("/") + 1) : "";
      deps.set(p, j ? externalUris(j).map((u) => dir + u).filter((d) => files.has(d)) : []);
    }
  const isDep = new Set([...deps.values()].flat());
  const previews = [...files.keys()].filter((p) => PREVIEW.test(p) && /\.(png|jpe?g|webp)$/i.test(p));
  const packPreview = previews.find((p) => !p.includes("/"));

  const groups = new Map<string, string[]>();
  for (const p of [...files.keys()].sort()) {
    const e = ext(p);
    if (!KIND_OF[e] || isDep.has(p) || licPaths.includes(p) || previews.includes(p)) continue;
    const stem = slug(p.split("/").pop()!.replace(/\.[^.]+$/, ""));
    // Same name in two real folders = two assets; format folders ("GLB format") do not count.
    const folder = p.split("/").slice(0, -1).filter((d) => !FORMAT_DIR.test(d)).map(slug).join("/");
    const k = `${KIND_OF[e] === "3d" ? "3d" : e}:${folder}:${stem}`;
    groups.set(k, [...(groups.get(k) ?? []), p]);
  }

  const cards: AssetCard[] = [];
  const ids = new Set<string>();
  for (const [k, paths] of groups) {
    const stem = k.slice(k.lastIndexOf(":") + 1);
    paths.sort((a, b) => FORMAT_ORDER.indexOf(ext(a)) - FORMAT_ORDER.indexOf(ext(b)));
    const main = paths[0];
    let kind = KIND_OF[ext(main)];
    if (kind === "2d" && meta.imageKind === "texture") kind = "texture";
    const cardFiles: CardFile[] = [];
    for (const p of paths) {
      cardFiles.push(await putFile(p, ext(p)));
      for (const d of deps.get(p) ?? []) cardFiles.push(await putFile(d, ext(p), true));
    }
    const name = main.split("/").pop()!.replace(/\.[^.]+$/, "");
    let id = `${meta.source}/${meta.pack}/${stem}`;
    for (let i = 2; ids.has(id); i++) id = `${meta.source}/${meta.pack}/${stem}-${i}`;
    ids.add(id);

    const size: NonNullable<AssetCard["size"]> = { bytes: cardFiles.reduce((s, f) => s + f.bytes, 0) };
    let sheet: SheetInfo | undefined;
    if (kind === "3d") {
      const j = gltfJson(files.get(main)!);
      if (j) size.triangles = triangles(j);
    } else if (kind === "2d" || kind === "texture") {
      const m = await sharp(files.get(main)!).metadata();
      size.width = m.width;
      size.height = m.height;
      sheet = sheetInfo(main, files, m.width ?? 0, m.height ?? 0);
    }
    const previewPath = previews.find((p) => slug(p.split("/").pop()!.replace(/\.[^.]+$/, "")) === stem) ?? packPreview;
    const preview = previewPath ? (await putFile(previewPath, ext(previewPath))).key : kind === "2d" || kind === "texture" ? cardFiles[0].key : undefined;
    const tags = [...new Set([...words(main), ...words(meta.pack)])].slice(0, 16);
    const credit = lic.class === "B" ? creditLine({ title: name, author, url: meta.pageUrl, spdx: lic.spdx }) : `${name} by ${author} (${meta.pageUrl}), ${lic.spdx}`;
    cards.push({
      id,
      source: meta.source,
      pack: meta.pack,
      name,
      pageUrl: meta.pageUrl,
      spdx: lic.spdx,
      licenceClass: lic.class,
      author,
      credit,
      kind,
      tags,
      styleTags: meta.styleTags ?? [],
      formats: [...new Set(paths.map(ext))],
      files: cardFiles,
      ...(preview ? { preview } : {}),
      size,
      ...(sheet ? { sheet } : {}),
      ...(meta.attribution ? { attribution: meta.attribution } : {}),
    });
  }
  return { cards };
}

/**
 * A sprite sheet: a sidecar <name>.json with frameWidth/frameHeight wins;
 * else a name with "sheet" or "strip" and a width that is a whole number of
 * square frames.
 */
function sheetInfo(path: string, files: PackFiles, w: number, h: number): SheetInfo | undefined {
  const side = files.get(path.replace(/\.[^.]+$/, ".json"));
  if (side) {
    try {
      const j = JSON.parse(side.toString("utf8")) as { frameWidth?: number; frameHeight?: number; fps?: number };
      if (j.frameWidth && j.frameHeight && w % j.frameWidth === 0 && h % j.frameHeight === 0)
        return { frameWidth: j.frameWidth, frameHeight: j.frameHeight, frames: (w / j.frameWidth) * (h / j.frameHeight), fps: j.fps ?? 8 };
    } catch {
      /* not a sheet sidecar */
    }
  }
  if (/(sheet|strip)/i.test(path) && h > 0 && w > h && w % h === 0) return { frameWidth: h, frameHeight: h, frames: w / h, fps: 8 };
  return undefined;
}
