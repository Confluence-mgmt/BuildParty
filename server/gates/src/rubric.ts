// T-54c (RS-3): the reviewer rubric. Every check is a must or a should, and
// is decided by code (hard facts) or by the reviewer (what code can't see).
// A missed must rejects the change; a missed should is a note for the next
// worker, never a reject. Style is compared with tolerance: palette by
// CIEDE2000 distance, fonts by class ("pixel font"), never by exact face.
import { paletteFrom, type Rgb } from "./png.ts";

export type Tier = "must" | "should";
export type DecidedBy = "code" | "reviewer";

/**
 * An acceptance criterion. Plain strings are must criteria with no mapped
 * evidence. `evidence` uses T-47's evidence types: `demo:<expectation
 * label>`, `shot:<shot label>`, `probe:<action>`, `test:<name>`,
 * `visible:<fact>`.
 */
export interface CriterionSpec {
  text: string;
  tier?: Tier;
  evidence?: string[];
}

export type EvidenceKind = "frame" | "expectation" | "probe" | "finding" | "mutant";

/** One piece of evidence the reviewer may cite, by id (F1 frames, D1 demo expectations, P1 probes, T1 findings, M1 mutant). */
export interface EvidenceItem {
  id: string;
  kind: EvidenceKind;
  label: string;
  /** Measured by code: a demo expectation's or probe's result. */
  ok?: boolean;
  detail?: string;
  /** Frames only: the PNG, and where it came from. */
  path?: string;
  source?: "demo" | "play" | "sheet" | "first-screen";
}

export interface RubricCriterion {
  id: string;
  text: string;
  tier: Tier;
  /** Evidence ids this criterion is mapped to; the reviewer must cite one of them. Empty: any evidence. */
  evidence: string[];
  /** Evidence refs that matched nothing (a demo label the worker never wrote): the criterion can't be shown. */
  unmatched: string[];
}

export type CheckKind = "frames" | "errors" | "blank" | "demo" | "mutant" | "hands-off" | "palette" | "font" | "look";

export interface RubricCheck {
  kind: CheckKind;
  tier: Tier;
  by: DecidedBy;
  detail: string;
}

export type FontClass = "pixel" | "serif" | "sans" | "monospace" | "handwritten";

export interface Rubric {
  criteria: RubricCriterion[];
  checks: RubricCheck[];
  palette: Rgb[];
  fontClass?: FontClass;
}

const SHOULD_MARK = /^\s*(\(should\)|\[should\]|should:)\s*/i;

const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

/** The font class a style bible asks for, from its words (a named face maps to its class). */
export function fontClassOf(text: string): FontClass | undefined {
  const t = text.toLowerCase();
  if (/pixel(-|\s)?(art\s)?font|bitmap font|press start|silkscreen|\bm5x7\b|pixelify|8-?bit font|\bpixel (type|text|lettering)/.test(t)) return "pixel";
  if (/monospace|mono font|typewriter|courier/.test(t)) return "monospace";
  if (/handwritten|hand-?lettered|brush (font|script)|script font|comic font/.test(t)) return "handwritten";
  if (/sans(-|\s)?serif|\bsans\b|rounded font|geometric font|helvetica|inter\b|nunito/.test(t)) return "sans";
  if (/\bserif\b|storybook serif|garamond|times/.test(t)) return "serif";
  return undefined;
}

/** Map one evidence ref (`demo:<label>`, `shot:<label>`, `probe:<action>`) to evidence ids. */
function resolveRef(ref: string, evidence: EvidenceItem[]): string[] | undefined {
  const m = ref.match(/^(demo|shot|probe|test|visible):\s*(.*)$/i);
  if (!m) return undefined;
  const kind = m[1].toLowerCase();
  const want = norm(m[2]);
  const some = (ids: string[]) => (ids.length ? ids : undefined);
  if (kind === "visible") return some(evidence.filter((e) => e.kind === "frame").map((e) => e.id));
  if (kind === "test") return some(evidence.filter((e) => e.kind === "finding" && (!want || norm(e.label).includes(want))).map((e) => e.id));
  const of: EvidenceKind = kind === "demo" ? "expectation" : kind === "shot" ? "frame" : "probe";
  const hits = evidence.filter((e) => e.kind === of && (norm(e.label) === want || (kind === "probe" && norm(e.label).includes(want))));
  return hits.length ? hits.map((e) => e.id) : undefined;
}

export function buildRubric(input: { acceptance: (string | CriterionSpec)[]; styleBible?: string; evidence: EvidenceItem[]; mutant?: boolean }): Rubric {
  const criteria = input.acceptance.map((a, i): RubricCriterion => {
    const spec = typeof a === "string" ? { text: a } : a;
    const marked = SHOULD_MARK.test(spec.text);
    const ids: string[] = [];
    const unmatched: string[] = [];
    for (const ref of spec.evidence ?? []) {
      const hit = resolveRef(ref, input.evidence);
      if (hit) ids.push(...hit.filter((h) => !ids.includes(h)));
      else unmatched.push(ref);
    }
    return { id: `C${i + 1}`, text: spec.text.replace(SHOULD_MARK, ""), tier: spec.tier ?? (marked ? "should" : "must"), evidence: ids, unmatched };
  });
  const palette = paletteFrom(input.styleBible ?? "");
  const fontClass = input.styleBible ? fontClassOf(input.styleBible) : undefined;
  const checks: RubricCheck[] = [
    { kind: "errors", tier: "must", by: "code", detail: "No error lines while playing or replaying the demo." },
    { kind: "blank", tier: "must", by: "code", detail: "The frames show a picture, not a blank or single-colour screen." },
  ];
  if (input.evidence.some((e) => e.kind === "expectation")) checks.push({ kind: "demo", tier: "must", by: "code", detail: "Every input demo expectation passes." });
  if (input.mutant) {
    checks.push({ kind: "mutant", tier: "must", by: "code", detail: "The demo fails on the unchanged game." });
    checks.push({ kind: "hands-off", tier: "must", by: "code", detail: "The demo's results differ from a replay with no input." });
  }
  if (palette.length) {
    checks.push({ kind: "palette", tier: "should", by: "code", detail: "Dominant colours near the style bible's palette (mean CIEDE2000); a gross departure is a must failure." });
  }
  if (fontClass) checks.push({ kind: "font", tier: "should", by: "reviewer", detail: `On-screen text uses a ${fontClass} font (the class, not the exact face).` });
  checks.push({ kind: "look", tier: "should", by: "reviewer", detail: "The look is in the spirit of the style bible (score 0 to 1); only a gross violation rejects." });
  return { criteria, checks, palette, fontClass };
}
