// T-52b: the credits a game must show, from its asset manifest text alone
// (no file system, no other imports), so the gallery page, the export README,
// the remix and the asset tools all build the same list. Class B lines are
// required; class A lines are thanks; source rules (Poly Haven) once each.
// `inherited` are class B lines frozen into a remix from its original
// (remixOf.assetCredits): they stay required even if the remix's own
// manifest lost the line.

export interface CreditLine {
  id: string;
  line: string;
}

export interface CreditsData {
  version: 1;
  /** Must be shown wherever the game is shown (class B). */
  required: CreditLine[];
  /** Thanks for CC0 assets (not required). */
  thanks: CreditLine[];
  /** Source attribution rules, once each. */
  sources: string[];
}

interface Line {
  id?: unknown;
  licenceClass?: unknown;
  credit?: unknown;
  attribution?: unknown;
}

const clip = (s: string, n = 400) => s.replace(/[\r\n]+/g, " ").trim().slice(0, n);

/** Library lines of a manifest text (bad or missing text = none). */
export function libraryLines(manifest: string | undefined): Line[] {
  if (!manifest) return [];
  try {
    const lib = (JSON.parse(manifest) as { library?: unknown }).library;
    return Array.isArray(lib) ? lib.filter((l): l is Line => !!l && typeof l === "object") : [];
  } catch {
    return [];
  }
}

export function creditsFromLines(lines: Line[], inherited: CreditLine[] = []): CreditsData {
  const sorted = lines
    .filter((l) => typeof l.id === "string" && typeof l.credit === "string")
    .map((l) => ({ id: l.id as string, line: clip(l.credit as string), cls: l.licenceClass, attribution: typeof l.attribution === "string" ? clip(l.attribution) : undefined }))
    .sort((a, b) => a.id.localeCompare(b.id));
  const required = new Map<string, string>();
  for (const l of sorted) if (l.cls === "B") required.set(l.id, l.line);
  // A remix keeps the credits it was made with (the manifest line wins when both exist).
  for (const l of inherited) if (l && typeof l.id === "string" && typeof l.line === "string" && !required.has(l.id)) required.set(l.id, clip(l.line));
  return {
    version: 1,
    required: [...required].sort(([a], [b]) => a.localeCompare(b)).map(([id, line]) => ({ id, line })),
    thanks: sorted.filter((l) => l.cls !== "B" && !required.has(l.id)).map((l) => ({ id: l.id, line: l.line })),
    sources: [...new Set(sorted.map((l) => l.attribution).filter((a): a is string => !!a))],
  };
}

export function creditsFromManifest(manifest: string | undefined, inherited: CreditLine[] = []): CreditsData {
  return creditsFromLines(libraryLines(manifest), inherited);
}

/** Markdown for an export README or a credits file. Empty string when there is nothing to credit. */
export function creditsMarkdown(c: CreditsData): string {
  const cell = (s: string) => s.replace(/[|\r\n]/g, " ");
  const out: string[] = [];
  if (c.required.length) {
    out.push("Required credits (CC-BY; keep these wherever the game is shown):", "");
    for (const l of c.required) out.push(`- ${cell(l.line)}`);
  }
  if (c.thanks.length) {
    if (out.length) out.push("");
    out.push("Thanks (CC0 and other free assets, credit not required):", "");
    for (const l of c.thanks) out.push(`- ${cell(l.line)}`);
  }
  if (c.sources.length) {
    if (out.length) out.push("");
    for (const s of c.sources) out.push(`- ${cell(s)}`);
  }
  return out.join("\n");
}
