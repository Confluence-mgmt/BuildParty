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
import { classifyLicence } from "../../assets/catalog/licence.ts";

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
export function licenceIssues(files: string[], read: (path: string) => Buffer | undefined): LicenceIssue[] {
  const issues: LicenceIssue[] = [];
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

  for (const f of files) {
    if (under(f, UPLOADS_DIR) && !f.toLowerCase().endsWith(".import")) {
      // Every upload file is class C, listed or not (a line that covers it already raised it, unless relabelled).
      if (!issues.some((i) => i.field === f && i.kind === "C")) {
        add({ field: f, kind: "C", message: `"${f.slice(UPLOADS_DIR.length)}" is an asset a friend uploaded, so it is private only: it can't go in the gallery or into remixes.`, fix: PRIVATE });
      }
    } else if (under(f, LIBRARY_DIR) && !covered.has(f)) {
      add({ field: f, kind: "X", message: `"${f}" is in the asset library folder but not in the game's asset list, so its licence is unknown.`, fix: "Import it again with the asset tools, or delete it." });
    }
  }
  return issues;
}

/** True when a version holds anything private-only (class C): such a game is never remixable or publishable. */
export function privateOnly(files: string[], read: (path: string) => Buffer | undefined): boolean {
  return licenceIssues(files, read).some((i) => i.kind === "C");
}
