/**
 * T-30 license block: a remix is a derivative work, so a game whose asset
 * manifest (.buildparty/assets.json, T-25) lists an asset under a license
 * that forbids derivatives cannot be remixed. The manifest's license field is
 * free text (each provider writes its own note), so this matches the ways
 * such licenses are written: Creative Commons "ND" variants, "no
 * derivatives", "all rights reserved", "proprietary".
 */

export interface Blocker {
  file: string;
  license: string;
  reason: string;
}

const FORBIDS: { re: RegExp; why: string }[] = [
  // CC BY-ND, CC-BY-NC-ND-4.0, "CC BY ND": ND as its own upper-case token.
  { re: /(^|[^A-Za-z])ND([^A-Za-z]|$)/, why: "a Creative Commons NoDerivatives (ND) license" },
  { re: /no[\s_-]*deriv/i, why: "a no-derivatives license" },
  { re: /all\s+rights\s+reserved/i, why: "all rights reserved" },
  { re: /proprietary/i, why: "a proprietary license" },
  { re: /(may|must)\s+not\s+be\s+(modified|changed|adapted|altered)/i, why: "a license that forbids changes" },
  { re: /\bno\s+(modifications?|changes|adaptations?)\b/i, why: "a license that forbids changes" },
];

/** Why a license forbids derivatives, or undefined when it allows them (or says nothing we recognise). */
export function forbidsDerivatives(license: string): string | undefined {
  return FORBIDS.find((f) => f.re.test(license))?.why;
}

/**
 * Assets that stop a remix. No manifest = nothing generated = no block. A
 * manifest that can't be read blocks: we can't check it.
 */
export function remixBlockers(manifest: string | undefined): Blocker[] {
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
    const lic = typeof license === "string" ? license : "";
    const why = forbidsDerivatives(lic);
    if (why) out.push({ file: String(file ?? "?").slice(0, 200), license: lic.slice(0, 300), reason: why });
  }
  return out;
}

/** One sentence for people: why this game can't be remixed. */
export function blockMessage(blockers: Blocker[]): string {
  if (!blockers.length) return "";
  const first = blockers[0];
  const more = blockers.length > 1 ? ` (and ${blockers.length - 1} more)` : "";
  return `This game can't be remixed: ${first.file}${more} uses ${first.reason}, which doesn't allow changed copies.`;
}
