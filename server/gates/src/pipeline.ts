// The gate pipeline: build check, playtest, reviewer, then merge. A change
// that fails any gate is rejected with the failing gate's name and a reason
// in plain words; later gates are skipped. The harness merges only accepted
// changes (server/harness/src/harness.ts).
import { copyFileSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readGameSoul } from "../../harness/src/checks.ts";
import { changedFiles } from "../../harness/src/workspace.ts";
import { verdictPasses } from "../../harness/src/harness.ts";
import type { CheckResult, Usage, Verdict } from "../../harness/src/types.ts";
import { appendEntry, DEBUG_LOG, formatEntries, matchEntries, readEntries, signatureOf } from "./debuglog.ts";
import { describePlaytest, loadGateAgent, readStyleBible } from "./reviewer.ts";
import type { BuildGate, GateInput, GateName, GateOutcome, GateReport, GateRunner, PlaytestReport, Playtester, Reviewer } from "./types.ts";

export interface PipelineOptions {
  /** docs/debug-log.md to read matches from. Default the repo's. */
  debugLog?: string;
  /** Append verified fixes to the debug log. Default false (tests and dry runs). */
  recordFixes?: boolean;
  /** Most images the reviewer gets. Default 5: the first screen when the game opens on a start menu, 3 shots and the frame sequence. */
  maxImages?: number;
}

export class GatePipeline implements GateRunner {
  constructor(
    private gates: { build: BuildGate; playtest: Playtester; reviewer: Reviewer },
    private opts: PipelineOptions = {},
  ) {}

  async run(input: GateInput): Promise<GateReport> {
    mkdirSync(input.outDir, { recursive: true });
    const outcomes: GateOutcome[] = [];
    const usage: Usage = { costUsd: 0, turns: 0 };
    const finish = (r: Omit<GateReport, "gates" | "usage">): GateReport => {
      const order: GateName[] = ["build", "playtest", "reviewer", "merge"];
      for (const g of order) {
        if (outcomes.some((o) => o.gate === g)) continue;
        if (g === "merge" && r.accepted) outcomes.push({ gate: "merge", ok: true, reason: "All gates passed; the change may merge." });
        else outcomes.push({ gate: g, ok: false, skipped: true, reason: `Skipped: the ${r.failedGate} gate failed.` });
      }
      let feedback: string | undefined;
      if (!r.accepted && r.failedGate) {
        const known = matchEntries(readEntries(this.opts.debugLog ?? DEBUG_LOG), r.failedGate, `${r.reason}\n${r.logTail ?? ""}`);
        feedback = [`Rejected at the ${r.failedGate} gate: ${r.reason}`, r.feedback, formatEntries(known), debuggerProtocol()]
          .filter(Boolean)
          .join("\n\n");
      }
      const report: GateReport = { ...r, feedback, gates: outcomes, usage };
      writeFileSync(join(input.outDir, "gates.json"), JSON.stringify(report, null, 2) + "\n");
      return report;
    };

    // 0. Game files may not touch the playtester's report or its script
    //    (cheap static check; the playtest also checks the report itself).
    const meddling = playtesterReferences(input.gameDir, input.copyDir);
    if (meddling.length) {
      const reason = `The change refers to the playtester's own report or script (${meddling.join(", ")}); games may not.`;
      outcomes.push({ gate: "build", ok: false, reason });
      return finish({ accepted: false, failedGate: "build", reason, screenshots: [] });
    }

    // 1. Build check.
    const build = await this.gates.build.run(input.copyDir, join(input.outDir, "build"));
    if (!build.ok) {
      const reason = buildReason(build);
      outcomes.push({ gate: "build", ok: false, reason });
      const logTail = stripAnsi(build.logTail);
      return finish({ accepted: false, failedGate: "build", reason, screenshots: [], logTail, feedback: `Build log tail:\n${logTail.slice(-3000)}` });
    }
    outcomes.push({ gate: "build", ok: true, reason: `Builds: ${build.steps.map((s) => s.name).join(", ")} passed.` });

    // 2. Playtest.
    const play = await this.gates.playtest.run(input.copyDir, join(input.outDir, "playtest"));
    const shots = [...play.screenshots, ...(play.sequence ? [play.sequence] : [])];
    if (!shots.length && build.screenshot) shots.push(build.screenshot);
    const screenshot = storeScreenshot(shots[shots.length > 1 && play.sequence ? shots.length - 2 : 0], input.outDir);
    if (!play.ok) {
      outcomes.push({ gate: "playtest", ok: false, reason: play.reason });
      const errs = play.errors.length ? `Errors while playing:\n- ${play.errors.slice(0, 8).join("\n- ")}` : "";
      return finish({
        accepted: false, failedGate: "playtest", reason: play.reason, screenshot, screenshots: shots, logTail: play.logTail,
        feedback: [describePlaytest(play), errs].filter(Boolean).join("\n\n"),
      });
    }
    outcomes.push({ gate: "playtest", ok: true, reason: play.reason });

    // 3. Reviewer (code-blind). GameSoul and style bible come from the untouched game, never the worker's copy.
    const images = pickImages(shots, this.opts.maxImages ?? 5);
    if (!images.length) {
      const reason = "No screenshots to review: the game rendered nothing a player could see.";
      outcomes.push({ gate: "reviewer", ok: false, reason });
      return finish({ accepted: false, failedGate: "reviewer", reason, screenshots: [] });
    }
    const rv = await this.gates.reviewer.review({
      task: input.task,
      acceptance: input.acceptance,
      gameSoul: readGameSoul(input.gameDir),
      styleBible: readStyleBible(input.gameDir),
      screenshots: images,
      playtest: describePlaytest(play),
      // Only the error lines the playtester extracted, not raw game output: the
      // game writes stdout and could print its own source or instructions.
      runLog: play.errors.join("\n"),
    });
    usage.costUsd += rv.usage.costUsd;
    usage.turns += rv.usage.turns;
    if (!verdictPasses(rv.verdict, input.acceptance)) {
      const reason = reviewReason(rv.verdict);
      outcomes.push({ gate: "reviewer", ok: false, reason });
      return finish({ accepted: false, failedGate: "reviewer", reason, verdict: rv.verdict, screenshot, screenshots: images });
    }
    outcomes.push({ gate: "reviewer", ok: true, reason: `Reviewer passed it (score ${rv.verdict.score}/10).` });
    return finish({ accepted: true, verdict: rv.verdict, screenshot, screenshots: images });
  }

  recordFix(failed: GateReport, fixSummary: string, project: string): void {
    if (!this.opts.recordFixes || !failed.failedGate || failed.failedGate === "reviewer") return;
    const file = this.opts.debugLog ?? DEBUG_LOG;
    const text = `${failed.reason}\n${failed.logTail ?? ""}`;
    // A known signature: bump its count and add the project (protocol, decision 0003).
    const known = matchEntries(readEntries(file), failed.failedGate, text)[0];
    appendEntry(
      {
        kind: "reactive",
        stage: known?.stage ?? failed.failedGate,
        signature: known?.signature ?? signatureOf(`${failed.reason}\n${errorText(failed.logTail)}`),
        cause: failed.reason ?? "unknown",
        fix: fixSummary.replace(/\s+/g, " ").slice(0, 300),
        verifiedBy: "harness: all gates passed on the next attempt",
        projects: [project],
      },
      file,
    );
  }
}

let protocol: string | undefined;
/** The debugger role's instructions (agents/debugger), handed to the next worker attempt. */
function debuggerProtocol(): string {
  return (protocol ??= `How to fix it:\n${loadGateAgent("debugger").prompt}`);
}

const TEXT_FILE = /\.(gd|gdshader|tscn|tres|cfg|godot|json|md|txt|import|gdextension)$/i;
const PLAYTESTER_MARKS = /BP_PLAYTEST|playtest\.gd/;

/** Text files the change added or edited that mention the playtester's report or script. */
export function playtesterReferences(gameDir: string, copyDir: string): string[] {
  const c = changedFiles(gameDir, copyDir);
  return [...c.added, ...c.modified].filter((rel) => {
    if (!TEXT_FILE.test(rel) || rel.startsWith("addons/buildparty_ci/")) return false;
    const abs = join(copyDir, rel);
    if (lstatSync(abs).size > 2_000_000) return false;
    return PLAYTESTER_MARKS.test(readFileSync(abs, "utf8"));
  });
}

const STEP_WORDS: Record<string, string> = {
  import: "The change breaks the Godot import",
  "genex-check": "A script or scene in the game no longer loads",
  test: "The game's GUT tests fail",
  "export-web": "The Web export fails",
  screenshot: "The game fails its startup run",
  timeout: "The build check timed out",
};

export function buildReason(r: CheckResult): string {
  const failed = r.steps.filter((s) => !s.ok).map((s) => s.name);
  const what = failed.length ? failed.map((f) => STEP_WORDS[f] ?? `The ${f} step fails`).join("; ") : "The build check failed";
  const first = errorText(r.logTail).split("\n")[0];
  return first ? `${what}: ${first.slice(0, 240)}` : `${what}.`;
}

/** The first error lines of a log, each with its "at: res://file:line" location when Godot gave one. */
export function errorText(log = ""): string {
  const lines = stripAnsi(log).split("\n").map((l) => l.trim());
  const out: string[] = [];
  for (let i = 0; i < lines.length && out.length < 5; i++) {
    if (!/^(SCRIPT ERROR|Parse Error|ERROR:|USER ERROR|USER SCRIPT ERROR)/.test(lines[i])) continue;
    if (/^ERROR: \d+ resources still in use at exit( \(run with --verbose for details\)\.)?\s*$/.test(lines[i])) continue; // Godot's leak report after quit
    const at = lines[i + 1]?.match(/^at: .*?\((res:\/\/[^)]+)\)/)?.[1];
    const line = at ? `${lines[i]} (at ${at})` : lines[i];
    if (!out.includes(line)) out.push(line);
  }
  return out.join("\n");
}

export function stripAnsi(s: string): string {
  return s.replace(/\u001b\[[0-9;]*m/g, "");
}

export function reviewReason(v: Verdict): string {
  const failed = v.criteria.filter((c) => !c.pass).map((c) => `${c.criterion}: ${c.reason}`);
  const parts = [...failed, ...v.reasons.filter((r) => !failed.some((f) => f.includes(r)))].slice(0, 4);
  return `The reviewer rejected it (score ${v.score}/10). ${parts.join(" ") || "Its verdict skipped or failed a criterion."}`;
}

/** Up to `max` images: the frame sequence always, then the shots spread over the run. */
function pickImages(shots: string[], max: number): string[] {
  if (shots.length <= max) return shots;
  const seq = shots.at(-1)!;
  const rest = shots.slice(0, -1);
  const step = rest.length / (max - 1);
  return [...Array.from({ length: max - 1 }, (_, i) => rest[Math.floor(i * step)]), seq];
}

function storeScreenshot(src: string | undefined, outDir: string): string | undefined {
  if (!src) return undefined;
  const dst = join(outDir, "screenshot.png");
  copyFileSync(src, dst);
  return dst;
}

export type { PlaytestReport };
