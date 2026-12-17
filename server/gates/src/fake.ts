// Stand-ins for CI and `--fake` runs: no API key needed.
// PaletteReviewer is the mocked reviewer the fixture tests use. It reads real
// screenshots and rejects a frame that is mostly off the style bible's
// palette, so the "wrong palette" fixture is caught by pixels, not by a flag.
import type { Usage, Verdict } from "../../harness/src/types.ts";
import { paletteFrom, paletteShare, readPng, distinctColours } from "./png.ts";
import type { Demo } from "./demo.ts";
import type { DemoReport, PlaytestReport, Playtester, Reviewer, ReviewerInput } from "./types.ts";

export class FakeReviewer implements Reviewer {
  calls: ReviewerInput[] = [];
  constructor(private decide: (i: ReviewerInput) => boolean | Verdict = () => true, private usage: Usage = { costUsd: 0.1, turns: 1 }) {}
  async review(input: ReviewerInput) {
    this.calls.push(input);
    const d = this.decide(input);
    const verdict: Verdict =
      typeof d === "boolean"
        ? {
            pass: d,
            score: d ? 8 : 2,
            reasons: [d ? "Matches the task and the look." : "Does not match the task or the look."],
            criteria: input.acceptance.map((c) => ({ criterion: c, pass: d, reason: d ? "seen in the screenshots" : "not seen" })),
          }
        : d;
    return { verdict, usage: this.usage };
  }
}

/** Share of the screenshot (not the contact sheet) that must sit on the palette. */
export const PALETTE_MIN_SHARE = 0.5;

/** A rule-based reviewer: on-palette and not blank passes, everything else fails. */
export class PaletteReviewer extends FakeReviewer {
  constructor() {
    super((i) => paletteVerdict(i));
  }
}

export function paletteVerdict(i: ReviewerInput): Verdict {
  const palette = paletteFrom(i.styleBible ?? "");
  const shots = i.screenshots.slice(0, Math.max(1, i.screenshots.length - 1));
  const facts = shots.map((s) => {
    const px = readPng(s);
    return { share: paletteShare(px, palette), colours: distinctColours(px) };
  });
  const share = Math.min(...facts.map((f) => f.share));
  const blank = facts.some((f) => f.colours < 2);
  const pass = !blank && share >= PALETTE_MIN_SHARE;
  const why = blank
    ? "A screenshot is blank."
    : pass
      ? `On palette: ${(share * 100).toFixed(0)}% of pixels match the style bible.`
      : `Off palette: only ${(share * 100).toFixed(0)}% of pixels are near the style bible's colours; the look breaks the style bible.`;
  return {
    pass,
    score: pass ? 8 : 2,
    reasons: [why],
    criteria: i.acceptance.map((c) => ({ criterion: c, pass, reason: why })),
  };
}

/** A playtester that returns a fixed report (pipeline unit tests). Pass `demo` to replay input demos too. */
export class FakePlaytester implements Playtester {
  calls: string[] = [];
  demoCalls: { copyDir: string; demo: Demo; file: string }[] = [];
  demo?: (copyDir: string, outDir: string, demo: Demo, file: string) => Promise<DemoReport>;
  constructor(
    private report: (copyDir: string, outDir: string) => PlaytestReport,
    demoReport?: (copyDir: string, outDir: string, demo: Demo, file: string) => DemoReport,
  ) {
    if (demoReport) {
      this.demo = async (copyDir, outDir, demo, file) => {
        this.demoCalls.push({ copyDir, demo, file });
        return demoReport(copyDir, outDir, demo, file);
      };
    }
  }
  async run(copyDir: string, outDir: string) {
    this.calls.push(copyDir);
    return this.report(copyDir, outDir);
  }
}
