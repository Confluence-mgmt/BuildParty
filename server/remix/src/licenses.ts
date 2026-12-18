/**
 * T-30 license block: a remix is a derivative work, so a game whose asset
 * manifest (.buildparty/assets.json, T-25) lists an asset under a license
 * that forbids derivatives cannot be remixed. The manifest's license field is
 * free text (each provider writes its own note), so this matches the ways
 * such licenses are written: Creative Commons "ND" variants, "no
 * derivatives", "all rights reserved", "proprietary".
 */

import { licenceIssues } from "../../safety/src/licence.ts";

export interface Blocker {
  file: string;
  license: string;
  reason: string;
  /** T-52b: the licence check's own sentence and fix, for library and uploaded assets. */
  detail?: string;
}

const CC_ND = "a Creative Commons NoDerivatives (ND) license";
const CHANGES = "a license that forbids changes";
const FORBIDS: { re: RegExp; why: string }[] = [
  // CC BY-ND, CC-BY-NC-ND-4.0, "cc by nd", "CC ND": the ND part of a Creative Commons name, any case.
  { re: /\bby[\s_-]*(?:nc[\s_-]*)?nd\b/i, why: CC_ND },
  { re: /\bcc[\s_-]*(?:by[\s_-]*)?(?:nc[\s_-]*)?nd\b/i, why: CC_ND },
  { re: /no[\s_-]*deriv/i, why: "a no-derivatives license" },
  { re: /all\s+rights\s+reserved/i, why: "all rights reserved" },
  { re: /proprietary/i, why: "a proprietary license" },
  { re: /\b(?:do|must|may|shall|can)\s*(?:not|n't)\s+(?:be\s+)?(?:modif|edit|alter|adapt|remix|chang)/i, why: CHANGES },
  { re: /\bno\s+(?:modifications?|changes|adaptations?|edits?|remix(?:es|ing)?)\b/i, why: CHANGES },
  { re: /\bunmodified\b/i, why: CHANGES },
  { re: /\beditorial\s+use\s+only\b/i, why: "an editorial-use-only license" },
];

/** Why a license forbids derivatives, or undefined when it allows them (or says nothing we recognise). */
export function forbidsDerivatives(license: string): string | undefined {
  return FORBIDS.find((f) => f.re.test(license))?.why;
}

/**
 * Assets that stop a remix. No manifest = nothing generated = no block. A
 * manifest that can't be read blocks: we can't check it.
 */
export function remixBlockers(manifest: string | undefined, game?: { files: string[]; read: (path: string) => Buffer | undefined }): Blocker[] {
  // T-52b: library and uploaded assets by licence class (C private only, X refused, unlisted library files).
  const lic: Blocker[] = game
    ? licenceIssues(game.files, game.read)
        .filter((i) => i.kind !== "B")
        .map((i) => ({ file: i.field, license: "", reason: i.kind === "C" ? "a private-only asset (Fab, Mixamo, paid or uploaded)" : i.kind === "check" ? "an asset list that can't be read" : "an asset whose licence can't be shared", detail: `${i.message} ${i.fix}` }))
    : [];
  return [...lic, ...generatedBlockers(manifest)];
}

function generatedBlockers(manifest: string | undefined): Blocker[] {
  if (manifest === undefined) return [];
  let assets: unknown;
  try {
    assets = (JSON.parse(manifest) as { assets?: unknown }).assets ?? [];
  } catch {
    return [{ file: ".buildparty/assets.json", license: "", reason: "the asset list can't be read, so its licenses can't be checked" }];
  }
  if (!Array.isArray(assets)) return [{ file: ".buildparty/assets.json", license: "", reason: "the asset list can't be read, so its licenses can't be checked" }];
  const out: Blocker[] = [];
  for (const a of assets) {
    if (!a || typeof a !== "object") continue;
    const { file, license } = a as { file?: unknown; license?: unknown };
    const lic = typeof license === "string" ? license.trim() : "";
    // No license at all: we can't tell it allows changes.
    const why = lic ? forbidsDerivatives(lic) : "no license, so it can't be checked";
    if (why) out.push({ file: String(file ?? "?").slice(0, 200), license: lic.slice(0, 300), reason: why });
  }
  return out;
}

/** One sentence for people: why this game can't be remixed. */
export function blockMessage(blockers: Blocker[]): string {
  if (!blockers.length) return "";
  const first = blockers[0];
  const more = blockers.length > 1 ? ` (and ${blockers.length - 1} more)` : "";
  if (first.detail) return `This game can't be remixed: ${first.detail}${more ? ` (${blockers.length - 1} more like it)` : ""}`;
  const why = first.license ? `uses ${first.reason}, which doesn't allow changed copies` : "has no license, so we can't tell it allows changed copies";
  return `This game can't be remixed: ${first.file}${more} ${why}.`;
}
