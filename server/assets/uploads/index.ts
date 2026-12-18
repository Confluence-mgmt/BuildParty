// T-52b bring your own assets: a friend uploads a GLB, PNG or OGG they own
// (a Fab or Mixamo download, a paid pack, their own art). It is stored in the
// game under assets/uploads/ with its Godot .import file and a library line
// of class C (LicenseRef-User-Upload) in .buildparty/assets.json. Class C is
// private only: from then on the game cannot be published to the gallery or
// remixed (the licence check in server/safety refuses it), until the upload
// is swapped for a library asset. The type is read from the bytes, never
// from the name; sizes are capped per type and per game.
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { readManifest, writeManifest } from "../src/manifest.ts";
import { writeCredits } from "../tools/credits.ts";
import { libraryImport } from "../tools/godot-import.ts";
import type { LibraryRecord } from "../tools/types.ts";
import type { CatalogKind } from "../catalog/types.ts";
import { defaultLedger } from "../../safety/src/ledger.ts";

export const UPLOADS_DIR = "assets/uploads";
export const UPLOAD_SPDX = "LicenseRef-User-Upload";

const MB = 1024 * 1024;
/** Largest file per type [guess: a rigged Mixamo GLB is 2 to 15 MB, a song OGG 3 to 8 MB]. */
export const UPLOAD_LIMITS = { glb: 20 * MB, png: 8 * MB, ogg: 10 * MB } as const;
/** Per game: files and total bytes of uploads [guess]. */
export const GAME_UPLOAD_LIMITS = { files: 40, bytes: 100 * MB };

export type UploadType = keyof typeof UPLOAD_LIMITS;
const KIND: Record<UploadType, CatalogKind> = { glb: "3d", png: "2d", ogg: "audio" };

/** What everyone sees once a game holds an upload. */
export const PRIVATE_NOTICE =
  "This game now has an asset you brought yourself, so it stays private: it can't be published to the gallery or remixed. Swap the upload for a free library asset to share the game.";

export type UploadErrorCode = "bad-type" | "too-big" | "game-full" | "bad-name" | "not-owned";

export class UploadError extends Error {
  constructor(
    readonly code: UploadErrorCode,
    message: string,
  ) {
    super(message);
  }
}

/** The type the bytes really are (GLB 2.0, PNG, Ogg), or undefined. */
export function sniff(b: Buffer): UploadType | undefined {
  if (b.length >= 20 && b.subarray(0, 4).toString("latin1") === "glTF" && b.readUInt32LE(4) === 2 && b.readUInt32LE(8) === b.length) return "glb";
  if (b.length >= 24 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) && b.subarray(12, 16).toString("latin1") === "IHDR") return "png";
  // Ogg Vorbis only (what Godot's Ogg importer reads): the first page carries the "\x01vorbis" identification header.
  if (b.length >= 35 && b.subarray(0, 4).toString("latin1") === "OggS" && b.subarray(0, 128).includes(Buffer.from("\x01vorbis", "latin1"))) return "ogg";
  return undefined;
}

/** A safe base name: lower-case letters, digits, dash and underscore, at most 48 characters. */
export function safeName(name: string): string {
  const base = name
    .replace(/\\/g, "/")
    .split("/")
    .pop()!
    .replace(/\.[A-Za-z0-9]{1,5}$/, "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^[-_]+|[-_]+$/g, "")
    .slice(0, 48)
    .replace(/[-_]+$/, "");
  return base;
}

export interface UploadInput {
  /** Absolute path of the game folder. */
  gameDir: string;
  /** The file name as the person picked it. */
  name: string;
  bytes: Buffer;
  /** Display name of who uploaded it (credited, private). */
  by: string;
  /** The person confirmed they own the asset or have a licence for it. */
  owned: boolean;
  now?: () => Date;
}

export interface UploadResult {
  record: LibraryRecord;
  notice: string;
  reused: boolean;
}

export interface UploadsState {
  uploads: LibraryRecord[];
  /** True when the game holds a class C asset (upload or otherwise): private only. */
  privateOnly: boolean;
  notice?: string;
  limits: { perType: typeof UPLOAD_LIMITS; perGame: typeof GAME_UPLOAD_LIMITS };
}

function atomicWrite(abs: string, body: Buffer | string): void {
  mkdirSync(dirname(abs), { recursive: true });
  const tmp = `${abs}.tmp-${process.pid}-${Math.random().toString(36).slice(2)}`;
  writeFileSync(tmp, body);
  renameSync(tmp, abs);
}

const mb = (n: number) => `${Math.round(n / MB)} MB`;

/** Files under assets/uploads/ on disk (not .import), with sizes: what the caps and privateOnly count, listed or not. */
export function uploadFiles(gameDir: string): { file: string; bytes: number }[] {
  const root = join(gameDir, UPLOADS_DIR);
  if (!existsSync(root)) return [];
  const st = lstatSync(root);
  if (st.isSymbolicLink()) throw new UploadError("bad-name", "The game's uploads folder is a link; it can't take uploads.");
  if (!st.isDirectory()) throw new UploadError("bad-name", "The game's uploads folder isn't a folder; it can't take uploads.");
  const out: { file: string; bytes: number }[] = [];
  for (const e of readdirSync(root, { withFileTypes: true, recursive: true })) {
    if (!(e.isFile() || e.isSymbolicLink()) || e.name.endsWith(".import") || e.name.includes(".tmp-")) continue;
    const abs = join(e.parentPath, e.name);
    out.push({ file: abs.slice(gameDir.length + 1).split(sep).join("/"), bytes: e.isSymbolicLink() ? lstatSync(abs).size : statSync(abs).size });
  }
  return out;
}

/** Refuses a write when the uploads folder (or anything on the way) leaves the game folder through a symlink. */
function insideGame(gameDir: string): string {
  const game = realpathSync(gameDir);
  let p = gameDir;
  for (const part of UPLOADS_DIR.split("/")) {
    p = join(p, part);
    if (existsSync(p) && lstatSync(p).isSymbolicLink()) throw new UploadError("bad-name", "The game's uploads folder is a link; it can't take uploads.");
    if (existsSync(p) && !lstatSync(p).isDirectory()) throw new UploadError("bad-name", "The game's uploads folder isn't a folder; it can't take uploads.");
  }
  mkdirSync(p, { recursive: true });
  const real = realpathSync(p);
  if (!real.startsWith(game + sep)) throw new UploadError("bad-name", "The game's uploads folder is outside the game; it can't take uploads.");
  return real;
}

export function uploadsOf(gameDir: string): UploadsState {
  const lib = readManifest(gameDir).library ?? [];
  const uploads = lib.filter((l) => l.source === "upload");
  // From the files too: an upload whose manifest line was lost still makes the game private only.
  const privateOnly = lib.some((l) => l.licenceClass === "C" || l.source === "upload") || uploadFiles(gameDir).length > 0;
  return { uploads, privateOnly, ...(privateOnly ? { notice: PRIVATE_NOTICE } : {}), limits: { perType: UPLOAD_LIMITS, perGame: GAME_UPLOAD_LIMITS } };
}

export function storeUpload(i: UploadInput): UploadResult {
  if (!i.owned) throw new UploadError("not-owned", "Only upload assets you own or have a licence for (your own art, a Fab or Mixamo download, a pack you bought). Tick the box to say so.");
  const type = sniff(i.bytes);
  if (!type) throw new UploadError("bad-type", "That file isn't a GLB model, a PNG picture or an OGG sound. Export it as one of those and try again.");
  if (i.bytes.length > UPLOAD_LIMITS[type]) throw new UploadError("too-big", `That ${type.toUpperCase()} is ${mb(i.bytes.length)}; the most is ${mb(UPLOAD_LIMITS[type])}. Shrink it and try again.`);
  const base = safeName(i.name);
  if (!base) throw new UploadError("bad-name", "Give the file a name with letters or numbers in it.");
  const sha256 = createHash("sha256").update(i.bytes).digest("hex");

  const m = readManifest(i.gameDir);
  const lib = m.library ?? [];
  const same = lib.find((l) => l.source === "upload" && l.sha256 === sha256 && existsSync(join(i.gameDir, l.file)));
  if (same) return { record: same, notice: PRIVATE_NOTICE, reused: true };

  // Counted from the folder on disk, listed or not.
  const onDisk = uploadFiles(i.gameDir);
  const uploads = onDisk;
  const used = onDisk.reduce((n, f) => n + f.bytes, 0);
  if (uploads.length >= GAME_UPLOAD_LIMITS.files) throw new UploadError("game-full", `This game already has ${uploads.length} uploads, the most it can hold. Remove one first.`);
  if (used + i.bytes.length > GAME_UPLOAD_LIMITS.bytes) throw new UploadError("game-full", `This game's uploads would pass ${mb(GAME_UPLOAD_LIMITS.bytes)}. Remove one first.`);

  // A free name: knight.glb, knight-2.glb, ... (another file with the same name is never overwritten).
  let name = `${base}.${type}`;
  for (let n = 2; existsSync(join(i.gameDir, UPLOADS_DIR, name)) || lib.some((l) => l.id === `upload/${name}`); n++) name = `${base}-${n}.${type}`;
  const file = `${UPLOADS_DIR}/${name}`;
  const dir = insideGame(i.gameDir);
  // T-52c: recorded first (a failed write leaves no file), so the bytes are private only wherever they end up.
  defaultLedger().record({ sha256, class: "C", why: "an asset a friend uploaded", name, at: (i.now?.() ?? new Date()).toISOString() });
  atomicWrite(join(dir, name), i.bytes);
  const imp = libraryImport(`res://${file}`, KIND[type]);
  if (imp) atomicWrite(join(dir, `${name}.import`), imp);

  const by = i.by.replace(/[\r\n]+/g, " ").trim().slice(0, 60) || "a friend";
  const record: LibraryRecord = {
    id: `upload/${name}`,
    kind: KIND[type],
    source: "upload",
    pack: "uploads",
    name,
    format: type,
    file,
    resPath: `res://${file}`,
    files: [file],
    spdx: UPLOAD_SPDX,
    licenceClass: "C",
    author: by,
    credit: `"${name}", uploaded by ${by} (private only)`,
    pageUrl: "",
    sha256,
    importedAt: (i.now?.() ?? new Date()).toISOString(),
  };
  const fresh = readManifest(i.gameDir);
  fresh.library = [...(fresh.library ?? []).filter((l) => l.id !== record.id), record];
  writeManifest(i.gameDir, fresh);
  writeCredits(i.gameDir);
  return { record, notice: PRIVATE_NOTICE, reused: false };
}

/** The bytes of an upload, for tests and the asset browser later. */
export function readUpload(gameDir: string, rec: LibraryRecord): Buffer {
  return readFileSync(join(gameDir, rec.file));
}
