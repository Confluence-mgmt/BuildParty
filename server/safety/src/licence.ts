// T-52b: the licence check inside PublishChecks (decision 0052b). No model,
// no network: it reads the version's .buildparty/assets.json `library` lines
// (T-52) and the file list, and refuses what may not go into the gallery:
//
// - class C (Fab, Mixamo, paid packs, a friend's own upload): private only,
//   so never in the gallery at any visibility (a private gallery entry can be
//   switched to public later without a new check) and never remixable;
// - class X, or a line whose recorded licence no longer reads as A, B or C
//   (a hand-edited manifest);
// - a class B line with no credit to show;
// - files under assets/uploads/ (always class C, listed or not);
// - files under assets/library/ that no library line covers (licence unknown).
//
// Each issue names the asset and the fix: swap it for a free library asset,
// or keep the game private (play it in the party, don't publish it).
//
// T-52c (decision 0052c) binds licences to bytes and reads 3D models:
//
// - any file whose sha256 is in the licence ledger as C or X (every upload
//   is recorded there) is refused wherever it sits and whatever it is called;
//   so is a file with the same sha256 as an upload line of the manifest;
// - each .glb / .gltf resolves its licence from, in order: its sidecar
//   (`<file>.licence.json`, hash must match), a manifest line with the same
//   sha256, the file's own metadata (CC0 passes flagged "unverified, from
//   file metadata"; CC-BY found there is refused until its credit is in the
//   asset list), else unknown = refused;
// - a sidecar whose hash doesn't match its file is ignored, and reported;
// - a malformed model is refused, never a crash.
import { classifyLicence } from "../../assets/catalog/licence.ts";
import { parseSidecar, SIDECAR_SUFFIX, type LicenceSidecar } from "../../assets/catalog/sidecar.ts";
import { kitHashes, sha256 } from "./extract.ts";
import { readModel } from "./gltf-meta.ts";
import { defaultLedger, type LicenceLedger } from "./ledger.ts";

export const MANIFEST = ".buildparty/assets.json";
export const UPLOADS_DIR = "assets/uploads/";
export const LIBRARY_DIR = "assets/library/";

export interface LicenceIssue {
  /** The asset's main file (or the manifest). */
  field: string;
  /** "C" private only, "X" refused or unknown, "B" credit missing, "check" unreadable. */
  kind: "C" | "X" | "B" | "check";
  message: string;
  fix: string;
}

const SWAP = "Swap it for a free library asset (CC0 works everywhere)";
const PRIVATE = `${SWAP}, or keep the game private: play it with your party and don't publish it.`;
const MODEL_FIX = "Swap it for a free library model (the asset tools add its licence), or keep the game private: play it with your party and don't publish it.";

/** 3D model files the check resolves a licence for. */
export const MODEL_EXT = /\.(glb|gltf)$/i;

export interface LicenceOptions {
  /** Upload and refusal records by sha256 (default: the process ledger, see ledger.ts). */
  ledger?: LicenceLedger;
  /** Hashes of our own kit files (skipped); default every file under games/_kits, games/_roblox, games/_shared, vendor. */
  known?: Set<string>;
}

/** How a model's licence was found. */
export interface ModelLicence {
  file: string;
  class: "A" | "B";
  spdx: string;
  author: string;
  credit: string;
  from: "sidecar" | "manifest" | "file-metadata";
  /** False when it comes only from the file's own metadata (anyone can write that). */
  verified: boolean;
  /** Files the model loads (a .gltf's .bin), allowed with it. */
  parts: string[];
}

export interface LicenceReport {
  issues: LicenceIssue[];
  /** Every model that may go out, and where its licence came from. */
  models: ModelLicence[];
  /** Things to tell the publisher that don't block (ignored sidecars, unverified licences). */
  notes: string[];
}

interface Line {
  id?: unknown;
  name?: unknown;
  file?: unknown;
  files?: unknown;
  spriteFrames?: unknown;
  licenceClass?: unknown;
  spdx?: unknown;
  author?: unknown;
  credit?: unknown;
  kind?: unknown;
  source?: unknown;
  sha256?: unknown;
}

/** Folder tests ignore case: "Assets/Uploads/x.glb" is still an upload (case-insensitive file systems). */
const under = (f: string, dir: string) => f.toLowerCase().startsWith(dir);

const str = (v: unknown, n = 160) => (typeof v === "string" ? v.replace(/[\r\n]+/g, " ").trim().slice(0, n) : "");

/** A short name people recognise: the asset's name, else its file. */
function label(l: Line): string {
  return str(l.name, 80) || str(l.id, 120) || str(l.file, 120) || "an asset";
}

/** What owning-only licence it is, in words. */
function privateWhy(spdx: string, source: string): string {
  if (source === "upload" || /user-upload/i.test(spdx)) return "an asset a friend uploaded";
  if (/fab/i.test(spdx)) return "a Fab asset";
  if (/mixamo/i.test(spdx)) return "a Mixamo asset";
  return "a paid or private asset";
}

/**
 * Licence issues of one game version. `files` are every file at that
 * version; `read` gives one file's bytes. Empty when the game may be
 * published and remixed.
 */
export function licenceIssues(files: string[], read: (path: string) => Buffer | undefined, o: LicenceOptions = {}): LicenceIssue[] {
  return licenceReport(files, read, o).issues;
}

/** The licence issues, the models that may go out (and how we know), and notes. */
export function licenceReport(files: string[], read: (path: string) => Buffer | undefined, o: LicenceOptions = {}): LicenceReport {
  const issues: LicenceIssue[] = [];
  const models: ModelLicence[] = [];
  const notes: string[] = [];
  const seen = new Set<string>();
  const add = (i: LicenceIssue) => {
    const key = `${i.field}\0${i.kind}`;
    if (seen.has(key)) return;
    seen.add(key);
    issues.push(i);
  };

  let lines: Line[] = [];
  if (files.includes(MANIFEST)) {
    const body = read(MANIFEST);
    let ok = false;
    try {
      const m = JSON.parse(body?.toString("utf8") ?? "") as { library?: unknown };
      if (m && typeof m === "object" && (m.library === undefined || Array.isArray(m.library))) {
        lines = ((m.library as unknown[] | undefined) ?? []).filter((l): l is Line => !!l && typeof l === "object");
        ok = true;
      }
    } catch {
      ok = false;
    }
    if (!ok) add({ field: MANIFEST, kind: "check", message: "The game's asset list can't be read, so its licences can't be checked.", fix: "Undo the last change to .buildparty/assets.json, or import the assets again." });
  }

  // Files each line accounts for (its files, their .import, its SpriteFrames).
  const covered = new Set<string>();
  for (const l of lines) {
    const own = [str(l.file, 400), ...(Array.isArray(l.files) ? l.files.map((f) => str(f, 400)) : [])].filter(Boolean);
    for (const f of own) {
      covered.add(f);
      covered.add(`${f}.import`);
    }
    const tres = str(l.spriteFrames, 400).replace(/^res:\/\//, "");
    if (tres) covered.add(tres);

    const where = str(l.file, 200) || MANIFEST;
    const name = label(l);
    const cls = l.licenceClass;
    const spdx = str(l.spdx, 80);
    const source = str(l.source, 40);
    // A line whose files sit in assets/uploads/ is an upload, whatever class it claims.
    const isUpload = own.some((f) => under(f, UPLOADS_DIR));
    if (cls === "C" || source === "upload" || isUpload) {
      add({ field: where, kind: "C", message: `"${name}" is ${privateWhy(spdx, isUpload ? "upload" : source)} (licence ${spdx || "private"}), so it is private only: it can't go in the gallery or into remixes.`, fix: PRIVATE });
      continue;
    }
    if (cls !== "A" && cls !== "B") {
      add({ field: where, kind: "X", message: `"${name}" has a licence we can't share (${cls === "X" ? "refused" : "no licence class"}).`, fix: `${SWAP}.` });
      continue;
    }
    // Re-read the licence: a line edited by hand (or by a worker) can't claim a class its licence doesn't have.
    const again = classifyLicence({ licence: spdx, author: str(l.author, 120), kind: typeof l.kind === "string" ? (l.kind as never) : undefined });
    if (again.class === "X" || again.class === "C" || (again.class === "A" && cls === "B") || (again.class === "B" && cls === "A")) {
      const why = again.class === "C" ? "a private-only licence" : again.class === "X" ? again.reason : `a licence that doesn't match its class ${cls}`;
      add({ field: where, kind: again.class === "C" ? "C" : "X", message: `"${name}" is listed as ${spdx || "no licence"}, which is ${why}.`, fix: again.class === "C" ? PRIVATE : `${SWAP}.` });
      continue;
    }
    if (cls === "B" && !str(l.credit)) {
      add({ field: where, kind: "B", message: `"${name}" is ${spdx} and needs a credit line, but its credit line is missing.`, fix: "Import it again from the library so its credit line comes back, or swap it for a CC0 asset." });
    }
  }

  // T-52c: hashes bind licences to bytes.
  const fileSet = new Set(files);
  const hashes = new Map<string, string | undefined>();
  const hashOf = (f: string): string | undefined => {
    if (!hashes.has(f)) {
      const b = read(f);
      hashes.set(f, b ? sha256(b) : undefined);
    }
    return hashes.get(f);
  };
  let known: Set<string> | undefined = o.known;
  const isKit = (f: string) => {
    const h = hashOf(f);
    return !!h && (known ??= kitHashes()).has(h);
  };
  const ledger = o.ledger ?? defaultLedger();
  const hasC = (f: string) => issues.some((i) => i.field === f && (i.kind === "C" || i.kind === "X"));
  const HEX = /^[0-9a-f]{64}$/;

  // Manifest lines by the hash of their main file; upload/C lines bind their hash as private only.
  const lineBySha = new Map<string, Line>();
  const privateSha = new Map<string, Line>();
  for (const l of lines) {
    const h = str(l.sha256, 64).toLowerCase();
    if (!HEX.test(h)) continue;
    const own = [str(l.file, 400), ...(Array.isArray(l.files) ? l.files.map((f) => str(f, 400)) : [])].filter(Boolean);
    if (l.licenceClass === "C" || str(l.source, 40) === "upload" || own.some((f) => under(f, UPLOADS_DIR))) privateSha.set(h, l);
    else if (!lineBySha.has(h)) lineBySha.set(h, l);
  }

  // 1. The ledger and upload lines, by hash, for every file of the game.
  // Every file, metadata names included: a hash match means these are the upload's bytes, whatever the name.
  for (const f of files) {
    if (hasC(f)) continue;
    const h = hashOf(f);
    if (!h) continue;
    const rec = ledger.lookup(h);
    const up = privateSha.get(h);
    if (rec?.class === "X") {
      add({ field: f, kind: "X", message: `"${f}" is the same file as ${rec.why} ("${rec.name}"), which has a licence we can't share.`, fix: `${SWAP}.` });
    } else if (rec || up) {
      const what = rec ? `${rec.why} ("${rec.name}")` : `${privateWhy(str(up!.spdx, 80), str(up!.source, 40))} ("${label(up!)}")`;
      add({ field: f, kind: "C", message: `"${f}" is the same file as ${what}, so it is private only: it can't go in the gallery or into remixes, whatever it is called.`, fix: PRIVATE });
    }
  }

  // 2. Sidecars: valid only when their hash matches the file next to them.
  const sidecars = new Map<string, LicenceSidecar>();
  const parts = new Map<string, string>();
  for (const sc of files.filter((f) => f.endsWith(SIDECAR_SUFFIX))) {
    const target = sc.slice(0, -SIDECAR_SUFFIX.length);
    if (!fileSet.has(target)) continue;
    const parsed = parseSidecar(read(sc)?.toString("utf8"));
    if (!parsed) {
      notes.push(`The licence file "${sc}" can't be read, so it was ignored.`);
      continue;
    }
    if (parsed.sha256 !== hashOf(target)) {
      notes.push(`The licence file "${sc}" doesn't match "${target}" (the file changed or the licence file was copied), so it was ignored.`);
      continue;
    }
    sidecars.set(target, parsed);
    for (const d of parsed.dependencies ?? []) if (fileSet.has(d.file) && hashOf(d.file) === d.sha256) parts.set(d.file, target);
    if (hasC(target)) continue;
    const name = parsed.id || target;
    if (parsed.class === "C") {
      add({ field: target, kind: "C", message: `"${name}" is ${privateWhy(parsed.spdx, parsed.source)} (licence ${parsed.spdx || "private"}), so it is private only: it can't go in the gallery or into remixes.`, fix: PRIVATE });
      continue;
    }
    const again = classifyLicence({ licence: parsed.spdx, author: parsed.author });
    if (again.class !== parsed.class) {
      add({ field: target, kind: again.class === "C" ? "C" : "X", message: `"${name}" has a licence file saying ${parsed.spdx || "no licence"}, which doesn't match its class ${parsed.class}.`, fix: again.class === "C" ? PRIVATE : `${SWAP}.` });
    }
  }

  // Files any model in the game loads as a picture (lower case: case-insensitive file systems).
  const pictures = new Set<string>();
  /** True when some picture uri can't be matched reliably: then no .bin is skipped. */
  let anyPicture = false;
  for (const f of files) {
    if (!MODEL_EXT.test(f)) continue;
    const b = read(f);
    const m = b ? readModel(b) : undefined;
    if (!m?.ok) continue;
    const dir = f.includes("/") ? f.slice(0, f.lastIndexOf("/") + 1) : "";
    // By file name, folded (case, "\\" or "/", "+" or space): any spelling a loader might resolve the same way.
    for (const u of m.imageUris) {
      // A "%" left after decoding (malformed escape), a query or fragment, or a trailing dot or space:
      // another loader or file system may resolve it to a .bin we would skip, so fail closed.
      if (/[%?#]|[. ]$/.test(u)) anyPicture = true;
      pictures.add(fold(u));
    }
  }

  // 3. Every 3D model: sidecar, then a manifest line by hash, then its own metadata, else unknown.
  for (const f of files) {
    // Uploads are class C whatever they hold (raised below).
    if (!MODEL_EXT.test(f) || hasC(f) || under(f, UPLOADS_DIR) || isKit(f)) continue;
    const b = read(f);
    if (!b) continue;
    const m = readModel(b);
    if (!m.ok) {
      add({ field: f, kind: "check", message: `"${f}" can't be read as a 3D model (${m.reason}).`, fix: "Export it again as a GLB (glTF 2.0) file, or swap it for a free library model." });
      continue;
    }
    const dir = f.includes("/") ? f.slice(0, f.lastIndexOf("/") + 1) : "";
    // Only buffers (a .gltf's .bin) go with the model; pictures it loads are files the content check reads.
    // Only .bin files the model loads as buffers and no model in the game loads as a picture under any
    // spelling of the name (an image uri is checked as a file).
    const own = m.bufferUris
      .map((u) => normal(dir + u))
      .filter((p): p is string => !!p && fileSet.has(p) && /\.bin$/i.test(p) && !anyPicture && !pictures.has(fold(p)));
    const sc = sidecars.get(f);
    const line = lineBySha.get(hashOf(f)!);
    if (sc) {
      if (sc.class === "B" && !creditListed(lines, sc.credit, hashOf(f)!)) {
        add({ field: f, kind: "B", message: `"${sc.id || f}" is ${sc.spdx} and needs a credit line, but the game's credits don't list it.`, fix: "Import it again from the library so its credit line comes back, or swap it for a CC0 model." });
        continue;
      }
      if (sc.class === "A" || sc.class === "B") models.push({ file: f, class: sc.class, spdx: sc.spdx, author: sc.author, credit: sc.credit, from: "sidecar", verified: true, parts: own });
      continue;
    }
    if (line) {
      // The line's own issues (class, licence, credit) were raised above.
      if (line.licenceClass === "A" || line.licenceClass === "B") models.push({ file: f, class: line.licenceClass, spdx: str(line.spdx, 80), author: str(line.author, 120), credit: str(line.credit, 400), from: "manifest", verified: true, parts: own });
      continue;
    }
    const meta = m.meta;
    const words = meta.license || meta.copyright;
    const c = words ? classifyLicence({ licence: words, author: meta.author, kind: "3d" }) : undefined;
    const title = meta.title || f.split("/").pop()!;
    if (c?.class === "A" || (c?.class === "B" && meta.author)) {
      const credit = `"${title}"${meta.author ? ` by ${meta.author}` : ""}${meta.source ? `, ${meta.source}` : ""}, ${c.spdx}`;
      if (c.class === "B") {
        add({ field: f, kind: "B", message: `"${f}" says in its own metadata that it is ${c.spdx} by ${meta.author} (unverified, from file metadata), and ${c.spdx} needs its credit shown, but the game's credits don't list it.`, fix: `Import it from the library instead, or add it to the game's asset list with this credit line: ${credit}` });
        continue;
      }
      models.push({ file: f, class: "A", spdx: c.spdx, author: meta.author, credit, from: "file-metadata", verified: false, parts: own });
      notes.push(`"${f}" is ${c.spdx}: unverified, from file metadata (no library record or licence file vouches for it).`);
      continue;
    }
    if (c && c.class === "C") {
      add({ field: f, kind: "C", message: `"${f}" says in its own metadata that it is ${privateWhy(c.spdx, "")} (${quoteWords(words)}), so it is private only: it can't go in the gallery or into remixes.`, fix: PRIVATE });
      continue;
    }
    if (c && c.class === "X" && c.reason !== "no licence given" && !/not recognised|unrecognised|unknown/i.test(c.reason)) {
      add({ field: f, kind: "X", message: `"${f}" says in its own metadata that it is under ${quoteWords(words)}: ${c.reason}, so we can't share it.`, fix: MODEL_FIX });
      continue;
    }
    add({ field: f, kind: "X", message: `"${f}" is a 3D model with no licence we can find (no library record, no licence file, nothing we recognise in the file itself), so we can't share it.`, fix: MODEL_FIX });
  }
  const allowedParts = new Set(models.flatMap((x) => x.parts));

  for (const f of files) {
    if (under(f, UPLOADS_DIR) && !f.toLowerCase().endsWith(".import")) {
      // Every upload file is class C, listed or not (a line that covers it already raised it, unless relabelled).
      if (!issues.some((i) => i.field === f && i.kind === "C")) {
        add({ field: f, kind: "C", message: `"${f.slice(UPLOADS_DIR.length)}" is an asset a friend uploaded, so it is private only: it can't go in the gallery or into remixes.`, fix: PRIVATE });
      }
    } else if (under(f, LIBRARY_DIR) && !covered.has(f) && !bySidecar(f) && !hasC(f) && !issues.some((i) => i.field === f)) {
      add({ field: f, kind: "X", message: `"${f}" is in the asset library folder but not in the game's asset list, so its licence is unknown.`, fix: "Import it again with the asset tools, or delete it." });
    }
  }
  return { issues, models, notes };

  /** A library-folder file a valid sidecar accounts for (the file, its .import, its parts, the sidecar itself). */
  function bySidecar(f: string): boolean {
    if (f.endsWith(SIDECAR_SUFFIX)) return true;
    const base = f.toLowerCase().endsWith(".import") ? f.slice(0, -".import".length) : f;
    return sidecars.has(base) || parts.has(base) || allowedParts.has(base);
  }
}

/** A file's name folded for matching picture uris: last path part, lower case, "+" as a space. */
function fold(p: string): string {
  return p.replace(/\\/g, "/").split("/").pop()!.toLowerCase().replace(/\+/g, " ");
}

/** A path inside the game, with ./ and ../ resolved ("\\" read as "/"); undefined when it leaves the game. */
export function normal(p: string): string | undefined {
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

/** True when a manifest line carries this credit (so the game page shows it). */
function creditListed(lines: Line[], credit: string, sha: string): boolean {
  return lines.some((l) => l.licenceClass === "B" && !!str(l.credit) && (str(l.sha256, 64).toLowerCase() === sha || str(l.credit, 400) === credit));
}

const quoteWords = (s: string) => `"${s.length > 80 ? `${s.slice(0, 79)}…` : s}"`;

/** True when a version holds anything private-only (class C): such a game is never remixable or publishable. */
export function privateOnly(files: string[], read: (path: string) => Buffer | undefined, o: LicenceOptions = {}): boolean {
  return licenceIssues(files, read, o).some((i) => i.kind === "C");
}
