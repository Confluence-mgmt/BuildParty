// assets.import: copies one catalog asset into a game under
// assets/library/<source>/<pack>/, writes its Godot .import files (and a
// SpriteFrames .tres for sprite sheets), adds a line with its licence class
// and credit to .buildparty/assets.json, and refreshes the credits data.
// Class C (private only) is refused for any game that is public, link
// shared, remixable or in the gallery.
import { existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { readManifest, writeManifest } from "../src/manifest.ts";
import type { Catalog } from "../catalog/catalog.ts";
import { sidecarJson, sidecarOf, type LicenceSidecar } from "../catalog/sidecar.ts";
import type { AssetCard, CardFile } from "../catalog/types.ts";
import { writeCredits } from "./credits.ts";
import { libraryImport, spriteFrames } from "./godot-import.ts";
import type { LibraryRecord } from "./types.ts";

/** Where the game may go; the strictest reading is used when unknown. */
export interface GameUse {
  visibility: "private" | "link" | "public";
  remixable?: boolean;
  gallery?: boolean;
}

export const STRICTEST: GameUse = { visibility: "public", remixable: true, gallery: true };

/** Godot-friendly order of formats to import. */
const PREFERRED = ["glb", "gltf", "fbx", "obj", "png", "webp", "jpg", "ogg", "wav", "mp3", "ttf", "otf"];

export class ImportRefused extends Error {}

export function licenceAllows(card: Pick<AssetCard, "licenceClass" | "id" | "spdx">, game: GameUse): string | undefined {
  if (card.licenceClass === "A" || card.licenceClass === "B") return undefined;
  if (card.licenceClass === "C") {
    if (game.visibility !== "private" || game.remixable || game.gallery) return `${card.id} is ${card.spdx} (class C, private only): it cannot go into a game that is ${game.gallery ? "in the gallery" : game.remixable ? "remixable" : game.visibility}`;
    return undefined;
  }
  return `${card.id} has a refused licence`;
}

export interface ImportOptions {
  catalog: Catalog;
  /** Absolute path of the game folder. */
  gameDir: string;
  id: string;
  game?: GameUse;
  /** Format to import (default the best Godot format the asset has). */
  format?: string;
  now?: () => Date;
}

export interface ImportResult extends LibraryRecord {
  /** Absolute paths written (assets, .import, .tres). */
  written: string[];
  reused: boolean;
}

const safePart = (s: string) => s.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^\.+/, "_");

function atomicWrite(abs: string, body: Buffer | string): void {
  mkdirSync(dirname(abs), { recursive: true });
  // Unique per call: parallel workers in one process never share a temp file.
  const tmp = `${abs}.tmp-${process.pid}-${Math.random().toString(36).slice(2)}`;
  writeFileSync(tmp, body);
  renameSync(tmp, abs);
}

export async function importAsset(o: ImportOptions): Promise<ImportResult> {
  const card = o.catalog.get(o.id);
  if (!card) throw new Error(`no asset ${o.id} in the catalog`);
  const why = licenceAllows(card, o.game ?? STRICTEST);
  if (why) throw new ImportRefused(why);

  const format = o.format ?? PREFERRED.find((f) => card.formats.includes(f)) ?? card.formats[0];
  if (!card.formats.includes(format)) throw new Error(`${o.id} has no ${format} (has ${card.formats.join(", ")})`);
  const files = card.files.filter((f) => f.format === format);
  const main = files.find((f) => !f.dependency)!;
  const base = join("assets", "library", safePart(card.source), safePart(card.pack));
  const rel = (f: CardFile) => join(base, ...f.path.split("/").map(safePart)).split(sep).join("/");
  const gameRoot = resolve(o.gameDir);

  const old = readManifest(o.gameDir).library?.find((l) => l.id === card.id);
  const mainRel = rel(main);
  // T-52c: the licence sidecar binds the card's licence to the main file's sha256 (and its dependencies').
  const sidecar: LicenceSidecar = {
    version: 1,
    file: mainRel,
    sha256: main.sha256,
    class: card.licenceClass,
    spdx: card.spdx,
    id: card.id,
    source: card.source,
    sourceUrl: card.pageUrl,
    author: card.author,
    credit: card.credit,
    ...(files.length > 1 ? { dependencies: files.filter((f) => f !== main).map((f) => ({ file: rel(f), sha256: f.sha256 })) } : {}),
  };
  const sidecarAbs = join(gameRoot, sidecarOf(mainRel));
  if (old && old.sha256 === main.sha256 && old.format === format && existsSync(join(gameRoot, mainRel))) {
    if (!existsSync(sidecarAbs)) {
      atomicWrite(sidecarAbs, sidecarJson(sidecar));
      return { ...old, written: [sidecarAbs], reused: true };
    }
    return { ...old, written: [], reused: true };
  }

  const written: string[] = [];
  for (const f of files) {
    const r = rel(f);
    const abs = resolve(gameRoot, r);
    if (!abs.startsWith(gameRoot + sep)) throw new Error(`bad path ${f.path}`);
    atomicWrite(abs, await o.catalog.bytes(f.key));
    written.push(abs);
    const imp = libraryImport(`res://${r}`, card.kind);
    // glTF buffers need no .import; glTF textures are imported with the scene by Godot itself.
    if (imp && (!f.dependency || card.kind === "texture")) {
      atomicWrite(`${abs}.import`, imp);
      written.push(`${abs}.import`);
    }
  }
  atomicWrite(sidecarAbs, sidecarJson(sidecar));
  written.push(sidecarAbs);
  let framesRes: string | undefined;
  if (card.sheet && card.size?.width) {
    const tres = mainRel.replace(/\.[^.]+$/, ".frames.tres");
    atomicWrite(join(gameRoot, tres), spriteFrames(`res://${mainRel}`, card.sheet, card.size.width));
    written.push(join(gameRoot, tres));
    framesRes = `res://${tres}`;
  }

  const rec: LibraryRecord = {
    id: card.id,
    kind: card.kind,
    source: card.source,
    pack: card.pack,
    name: card.name,
    format,
    file: mainRel,
    resPath: `res://${mainRel}`,
    ...(framesRes ? { spriteFrames: framesRes } : {}),
    files: files.map(rel),
    spdx: card.spdx,
    licenceClass: card.licenceClass,
    author: card.author,
    credit: card.credit,
    pageUrl: card.pageUrl,
    ...(card.attribution ? { attribution: card.attribution } : {}),
    sha256: main.sha256,
    importedAt: (o.now?.() ?? new Date()).toISOString(),
  };
  const m = readManifest(o.gameDir);
  m.library = [...(m.library ?? []).filter((l) => l.id !== rec.id), rec];
  writeManifest(o.gameDir, m);
  writeCredits(o.gameDir);
  return { ...rec, written, reused: false };
}
