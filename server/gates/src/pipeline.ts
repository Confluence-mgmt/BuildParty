// The gate pipeline: build check, playtest, reviewer, then merge. A change
// that fails any gate is rejected with the failing gate's name and a reason
// in plain words; later gates are skipped. The harness merges only accepted
// changes (server/harness/src/harness.ts).
import { copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { readGameSoul } from "../../harness/src/checks.ts";
import { changedFiles } from "../../harness/src/workspace.ts";
import { verdictPasses } from "../../harness/src/harness.ts";
import type { CheckResult, Usage, Verdict } from "../../harness/src/types.ts";
import { appendEntry, DEBUG_LOG, formatEntries, matchEntries, readEntries, signatureOf } from "./debuglog.ts";
import { demoFile, describeDemo, isMechanicTask, loadDemo, missingDemoMessage, validTaskId, type Demo } from "./demo.ts";
import { describePlaytest, loadGateAgent, readStyleBible } from "./reviewer.ts";
import { verdictInputFor, writeBundle } from "./evidence.ts";
import { decide, type CodeFirstVerdict, type Judge } from "./verdict.ts";
import { contractReason, parseContract, scenarioOutcome, scenarioTitle, type ContractFailure } from "./contract.ts";
import type { DemoReport, BuildGate, GateInput, GateName, GateOutcome, GateReport, GateRunner, PlaytestReport, Playtester, Reviewer } from "./types.ts";

export interface PipelineOptions {
  /** docs/debug-log.md to read matches from. Default the repo's. */
  debugLog?: string;
  /** Append verified fixes to the debug log. Default false (tests and dry runs). */
  recordFixes?: boolean;
  /** Most images the reviewer gets. Default 5: the first screen when the game opens on a start menu, 3 shots and the frame sequence. */
  maxImages?: number;
  /** With an input demo: most demo images (marked shots, then its frame sheet). Default 5. Random play then adds up to 3. */
  maxDemoImages?: number;
  /**
   * T-47 mutant check (research R3; GameLogicBench's mutants, PlayProof's
   * hands-off run): after the demo passes on the change, replay it on the
   * unchanged game, and (mechanic tasks whose demo presses keys) with no
   * input. A demo that passes either way proves nothing about the change and
   * fails the playtest gate before the reviewer. Default off (the party's real
   * workers turn it on; the dry fakes and older callers keep today's gates).
   */
  mutantCheck?: boolean;
  /**
   * T-54b fix (research PR 124, item 3): the worker's own demo is evidence, not
   * a gate. A demo whose game ran cleanly but whose expectations failed no
   * longer rejects at playtest: the reviewer judges the change from the frames
   * and random play, told the demo is not proof. A demo counts as proof only
   * when it passes and differs from the base and hands-off replays (mutant
   * check). Errors or a crash during the demo still reject. Default off; the
   * eval sweep and the party's real workers turn it on.
   */
  demoEvidence?: boolean;
}

/**
 * T-54e: the demo ran to its end, rendered frames, logged no error, and the
 * only failing check is its expectations (not "did not run to its end", not
 * "no frames"). Only then is a failing worker demo evidence instead of a reject.
 */
export function onlyExpectationsFailed(r: DemoReport): boolean {
  const res = r.demo.results;
  if (!res.length || !res.some((x) => !x.ok) || r.errors.length) return false;
  if (res.some((x) => x.detail.startsWith("no result:"))) return false;
  if (!r.demo.frames || !r.demo.screenshots.length) return false;
  return r.checks.every((c) => c.ok || (c.name === "demo" && / failed \d+ of \d+ expectation/.test(c.detail)));
}

/** What the reviewer is told about a failing worker demo under demoEvidence. */
export const DEMO_NOT_PROOF =
  "The worker's own input demo FAILED some of its expectations (worker-written expectations are often wrong: a wrong node path, a total instead of a change).";

export const MUTANT_BASE_REASON =
  "Your demo passes without your change (replayed on the unchanged game, every expectation already passed): check something only the new mechanic does.";
export const MUTANT_HANDS_OFF_REASON =
  "Your demo's results are the same with no input at all (a hands-off replay of the same length): make the demo press the keys that use the new mechanic, and expect what only those presses cause.";

export class GatePipeline implements GateRunner {
  constructor(
    /**
     * judge (T-54c): when set, the reviewer gate is the code-first verdict
     * (src/verdict.ts): code decides the hard facts, the judge only what code
     * can't. Unset: the classic reviewer. Live callers pass codeFirstJudge(), on by default (BP_REVIEWER=classic opts out).
     */
    private gates: { build: BuildGate; playtest: Playtester; reviewer: Reviewer; judge?: Judge },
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
    input.onGate?.("build");
    const build = await this.gates.build.run(input.copyDir, join(input.outDir, "build"));
    if (!build.ok) {
      const reason = buildReason(build);
      outcomes.push({ gate: "build", ok: false, reason });
      const logTail = stripAnsi(build.logTail);
      return finish({ accepted: false, failedGate: "build", reason, screenshots: [], logTail, feedback: `Build log tail:\n${logTail.slice(-3000)}` });
    }
    outcomes.push({ gate: "build", ok: true, reason: `Builds: ${build.steps.map((s) => s.name).join(", ")} passed.` });

    // 2a. Input demo (T-08c): the worker's scripted proof that the mechanic works.
    input.onGate?.("playtest");
    const d = await this.demo(input);
    if ("reason" in d) {
      outcomes.push({ gate: "playtest", ok: false, reason: d.reason });
      return finish({ accepted: false, failedGate: "playtest", reason: d.reason, screenshots: d.screenshots, feedback: d.feedback, logTail: d.logTail, demo: d.summary });
    }
    const demo = d.report;
    // 2a'. T-95: the plan's contract, replayed on the copy (owned by the gate, not the worker).
    if (input.contract !== undefined) {
      const c = await this.contract(input);
      if (c) {
        outcomes.push({ gate: "playtest", ok: false, reason: c.reason });
        return finish({ accepted: false, failedGate: "playtest", reason: c.reason, screenshots: c.screenshots, feedback: c.feedback, logTail: c.logTail, ...(demo ? { demo: summary(demo) } : {}) });
      }
    }
    const mutant = "mutant" in d ? d.mutant : undefined;
    const notProof = "notProof" in d ? d.notProof : undefined;
    const demoNotProof = !!notProof;

    // 2b. Playtest: probes plus seeded random play (with a demo: the crash and soak check).
    const play = await this.gates.playtest.run(input.copyDir, join(input.outDir, "playtest"));
    const shots = [...play.screenshots, ...(play.sequence ? [play.sequence] : [])];
    if (!shots.length && build.screenshot) shots.push(build.screenshot);
    const demoShots = demo ? demo.demo.screenshots.filter((p) => p !== demo.demo.sequence) : [];
    const screenshot = storeScreenshot(demoShots.at(-1) ?? shots[shots.length > 1 && play.sequence ? shots.length - 2 : 0], input.outDir);
    const demoSummary = demo ? summary(demo) : undefined;
    if (!play.ok) {
      outcomes.push({ gate: "playtest", ok: false, reason: play.reason });
      const errs = play.errors.length ? `Errors while playing:\n- ${play.errors.slice(0, 8).join("\n- ")}` : "";
      return finish({
        accepted: false, failedGate: "playtest", reason: play.reason, screenshot, screenshots: shots, logTail: play.logTail,
        feedback: [describePlaytest(play), errs].filter(Boolean).join("\n\n"), demo: demoSummary,
      });
    }
    outcomes.push({ gate: "playtest", ok: true, reason: play.reason });

    // 3. Reviewer (code-blind). GameSoul and style bible come from the untouched game, never the worker's copy.
    const images = demo
      ? [...pickImages(demo.demo.screenshots, this.opts.maxDemoImages ?? 5), ...pickImages(shots, 3)]
      : pickImages(shots, this.opts.maxImages ?? 5);
    if (!images.length) {
      const reason = "No screenshots to review: the game rendered nothing a player could see.";
      outcomes.push({ gate: "reviewer", ok: false, reason });
      return finish({ accepted: false, failedGate: "reviewer", reason, screenshots: [] });
    }
    input.onGate?.("reviewer");
    const gameSoul = readGameSoul(input.gameDir);
    const styleBible = readStyleBible(input.gameDir);
    // Always stored, whichever reviewer runs, so a sweep can re-judge it (make reviewer-rejudge).
    const evidence = verdictInputFor({ input, gameSoul, styleBible, images, demo, play, ...(mutant ? { mutant } : {}), ...(demoNotProof ? { demoNotProof } : {}) });
    writeBundle(input.outDir, input.taskId ?? "gates", evidence);
    if (this.gates.judge) {
      const v = await decide(evidence, this.gates.judge);
      usage.costUsd += v.usage.costUsd;
      usage.turns += v.usage.turns;
      if (!verdictPasses(v, input.acceptance)) {
        const reason = codeFirstReason(v);
        outcomes.push({ gate: "reviewer", ok: false, reason });
        return finish({ accepted: false, failedGate: "reviewer", reason, verdict: v, screenshot, screenshots: images, demo: demoSummary, feedback: codeFirstFeedback(v) });
      }
      const noted = v.notes.length ? ` Notes (not required): ${v.notes.slice(0, 3).join(" ")}` : "";
      outcomes.push({ gate: "reviewer", ok: true, reason: `Reviewer passed it (score ${v.score}/10, code-first verdict).${noted}` });
      return finish({ accepted: true, verdict: v, screenshot, screenshots: images, demo: demoSummary });
    }
    const rv = await this.gates.reviewer.review({
      task: input.task,
      acceptance: input.acceptance,
      gameSoul,
      styleBible,
      screenshots: images,
      playtest: demo
        ? `Random play after the demo (a crash and soak check only; judge the mechanic from the demo):\n${describePlaytest(play)}`
        : describePlaytest(play),
      // Only the error lines the playtester extracted, not raw game output: the
      // game writes stdout and could print its own source or instructions.
      runLog: [...new Set([...(demo?.errors ?? []), ...play.errors])].join("\n"),
      ...(demo ? { demo: notProof ? `NOTE: ${notProof} So the worker's demo is NOT proof either way: judge the change from the frames and the random play.\n\n${describeDemo(demo.demo)}` : describeDemo(demo.demo) } : {}),
    });
    usage.costUsd += rv.usage.costUsd;
    usage.turns += rv.usage.turns;
    if (!verdictPasses(rv.verdict, input.acceptance)) {
      const reason = reviewReason(rv.verdict);
      outcomes.push({ gate: "reviewer", ok: false, reason });
      return finish({ accepted: false, failedGate: "reviewer", reason, verdict: rv.verdict, screenshot, screenshots: images, demo: demoSummary });
    }
    outcomes.push({ gate: "reviewer", ok: true, reason: `Reviewer passed it (score ${rv.verdict.score}/10).` });
    return finish({ accepted: true, verdict: rv.verdict, screenshot, screenshots: images, demo: demoSummary });
  }

  /**
   * T-08c. No task id: nothing to do (manual runs). A demo file: validate and
   * replay it; any failed expectation fails the playtest gate. No demo on a
   * mechanic task: fail with "add an input demo".
   */
  private async demo(input: GateInput): Promise<
    { report?: DemoReport; mutant?: { baseAllPass: boolean; handsOffSame: boolean; detail?: string }; notProof?: string } | { reason: string; feedback?: string; screenshots: string[]; logTail?: string; summary?: GateReport["demo"] }
  > {
    const id = input.taskId;
    if (!id) return {};
    if (!validTaskId(id)) throw new Error(`gates: task id ${JSON.stringify(id)} is not a valid demo file name`);
    const file = demoFile(input.copyDir, id);
    const rel = relative(input.copyDir, file);
    if (!existsSync(file)) {
      const required = input.mechanic ?? isMechanicTask(input.task);
      return required ? { reason: missingDemoMessage(id), feedback: DEMO_HOW_TO, screenshots: [] } : {};
    }
    const loaded = loadDemo(file, input.copyDir);
    if (!loaded.ok) {
      return { reason: `The input demo ${rel} is invalid: ${loaded.error}.`, feedback: DEMO_HOW_TO, screenshots: [] };
    }
    if (!this.gates.playtest.demo) {
      return { reason: `The input demo ${rel} can't be replayed: this playtester has no demo support.`, screenshots: [] };
    }
    const report = await this.gates.playtest.demo(input.copyDir, join(input.outDir, "demo"), loaded.demo, file);
    let mutant: { baseAllPass: boolean; handsOffSame: boolean; detail?: string } | undefined;
    if (report.ok && this.opts.mutantCheck) {
      const m = await this.mutant(input, loaded.demo, rel, report);
      mutant = m.result;
      const why = m.why;
      if (why && this.opts.demoEvidence) return { report, mutant: m.result!, notProof: why };
      if (why) {
        return {
          reason: why,
          feedback: [why, describeDemo(report.demo), DEMO_HOW_TO].join("\n\n"),
          screenshots: report.demo.screenshots,
          logTail: report.logTail,
          summary: summary(report),
        };
      }
    }
    // Evidence, not a gate: the game ran cleanly (every playtest check but the expectations passed, no error lines).
    if (!report.ok && this.opts.demoEvidence && onlyExpectationsFailed(report)) {
      return { report, notProof: DEMO_NOT_PROOF };
    }
    if (!report.ok) {
      const errs = report.errors.length ? `Errors during the demo:\n- ${report.errors.slice(0, 8).join("\n- ")}` : "";
      return {
        reason: report.reason,
        feedback: [describeDemo(report.demo), errs, DEMO_HOW_TO].filter(Boolean).join("\n\n"),
        screenshots: report.demo.screenshots,
        logTail: report.logTail,
        summary: summary(report),
      };
    }
    return mutant ? { report, mutant } : { report };
  }

  /**
   * T-95: replay every scenario of the plan's contract on the copy. Returns why
   * the change fails it, or undefined when every check passes. An invalid
   * contract or a playtester without demo support is the plan's (or the
   * machine's) fault, never a pass: it rejects with that reason.
   */
  private async contract(input: GateInput): Promise<{ reason: string; feedback?: string; screenshots: string[]; logTail?: string } | undefined> {
    const parsed = parseContract(input.contract);
    if (!parsed.ok) return { reason: `The plan's contract is invalid: ${parsed.error}.`, screenshots: [] };
    const playtest = this.gates.playtest;
    if (!playtest.demo) return { reason: "The plan's contract can't be replayed: this playtester has no demo support.", screenshots: [] };
    const failures: ContractFailure[] = [];
    const shots: string[] = [];
    let logTail: string | undefined;
    const outDir = join(input.outDir, "contract");
    for (const [i, s] of parsed.contract.scenarios.entries()) {
      const dir = join(outDir, `scenario-${i + 1}`);
      const r = await playtest.demo(input.copyDir, dir, s, join(dir, "contract.json"));
      const o = scenarioOutcome(r, parsed.contract.allow_errors);
      if (o.ok) continue;
      const failed = [...o.failed, ...(o.broken ? [{ label: "the scenario runs cleanly", detail: o.broken }] : [])];
      failures.push({ scenario: i + 1, title: scenarioTitle(s, i), failed });
      shots.push(...r.demo.screenshots);
      logTail ??= r.logTail;
    }
    writeFileSync(join(input.outDir, "contract.json"), JSON.stringify({ promise: parsed.contract.promise, failures }, null, 2) + "\n");
    if (!failures.length) return undefined;
    const reason = contractReason(parsed.contract, failures);
    const feedback = [
      reason,
      "The plan's checks were written before you coded, from the request and the unchanged game; they are replayed on your copy exactly as listed. Make the game do what they measure (the request's numbers, every part of it, nothing else broken).",
    ].join("\n\n");
    return { reason, feedback, screenshots: shots.slice(0, 5), ...(logTail ? { logTail } : {}) };
  }

  /**
   * T-47 mutant check. The base replay runs on a copy of the worker's copy
   * with every changed file put back as it was (same imports, same CI addon:
   * only the change is gone), plus the demo file. Returns why the demo proves
   * nothing, or undefined when it does.
   */
  private async mutant(
    input: GateInput, demo: Demo, rel: string, report: DemoReport,
  ): Promise<{ why?: string; result?: { baseAllPass: boolean; handsOffSame: boolean; detail?: string } }> {
    const playtest = this.gates.playtest;
    if (!playtest.demo) return {};
    const outDir = join(input.outDir, "mutant");
    mkdirSync(outDir, { recursive: true });
    const scratch = mkdtempSync(join(tmpdir(), "bp-mutant-"));
    const notes: string[] = [];
    try {
      const base = join(scratch, "game");
      cpSync(input.copyDir, base, { recursive: true, verbatimSymlinks: true });
      const c = changedFiles(input.gameDir, input.copyDir);
      for (const f of c.added) rmSync(join(base, f), { force: true });
      for (const f of [...c.modified, ...c.deleted]) {
        mkdirSync(dirname(join(base, f)), { recursive: true });
        copyFileSync(join(input.gameDir, f), join(base, f));
      }
      const baseFile = join(base, rel);
      mkdirSync(dirname(baseFile), { recursive: true });
      copyFileSync(join(input.copyDir, rel), baseFile);
      const b = await playtest.demo(base, join(outDir, "base"), demo, baseFile);
      // A preset (setup.set) of a property only the change adds cannot be set on
      // the base; that alone is no proof the demo needs the change: judge the
      // base run on its expectations then (T-95).
      const onlySetup = !b.ok && b.demo.ok && b.checks.filter((c) => !c.ok).every((c) => c.name === "demo-setup");
      const basePass = b.ok || onlySetup;
      notes.push(`base: ${basePass ? `passed${onlySetup ? " (a preset could not be set there)" : ""}` : `failed (${b.demo.failed} of ${b.demo.results.length} expectations)`}`);
      if (basePass) return { why: MUTANT_BASE_REASON, result: { baseAllPass: true, handsOffSame: false, detail: notes.join("; ") } };
      const mechanic = input.mechanic ?? isMechanicTask(input.task);
      // A demo with no inputs is a passive check (a slower critter): the base replay is its whole mutant test.
      if (mechanic && demo.inputs.length) {
        const handsOff: Demo = { ...demo, inputs: [] };
        const h = await playtest.demo(input.copyDir, join(outDir, "hands-off"), handsOff, join(input.copyDir, rel));
        const same = h.demo.results.length === report.demo.results.length && h.demo.results.every((x, i) => x.ok === report.demo.results[i].ok);
        notes.push(`hands-off: ${same ? "same results" : "different results"}`);
        if (same) return { why: MUTANT_HANDS_OFF_REASON, result: { baseAllPass: false, handsOffSame: true, detail: notes.join("; ") } };
      }
      return { result: { baseAllPass: false, handsOffSame: false, detail: notes.join("; ") } };
    } finally {
      writeFileSync(join(outDir, "mutant.txt"), `${notes.join("\n")}\n`);
      rmSync(scratch, { recursive: true, force: true });
    }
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

const DEMO_HOW_TO = [
  "Input demo format (.buildparty/demos/<task id>.json, at most 30 s):",
  '{"version": 1, "duration_ms": 3000, "inputs": [{"t_ms": 500, "action": "jump", "pressed": true}, {"t_ms": 600, "action": "jump", "pressed": false}],',
  ' "shots": [{"t_ms": 900, "label": "top of the jump"}],',
  ' "expect": [{"label": "the player leaves the ground", "from_ms": 500, "to_ms": 1500, "reduce": "min", "subject": "player", "property": "global_position:y", "relative": true, "op": "lt", "value": -100}]}',
  "Demo time 0 is when the game is in play (after any start menu). Actions come from the game's input map. subject is player, node (with path) or group (counts nodes).",
].join("\n");

function summary(r: DemoReport): NonNullable<GateReport["demo"]> {
  const d = r.demo;
  return { file: d.file, ok: d.ok, passed: d.passed, failed: d.failed, results: d.results.map(({ label, ok, detail }) => ({ label, ok, detail })) };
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

/** Why the code-first verdict rejected it, in plain words (code-decided rejects name no score). */
export function codeFirstReason(v: CodeFirstVerdict): string {
  const why = v.reasons.slice(0, 4).join(" ") || "Its verdict skipped or failed a criterion.";
  return v.decidedBy === "code" ? `Rejected by measurement before the reviewer looked: ${why}` : `The reviewer rejected it (score ${v.score}/10). ${why}`;
}

/** For the next attempt: every failed check and criterion, then the notes (shoulds and soft look findings). */
export function codeFirstFeedback(v: CodeFirstVerdict): string {
  const failed = [
    ...v.checks.filter((c) => !c.ok && c.tier === "must").map((c) => `- ${c.kind}: ${c.detail}`),
    ...v.criteria.filter((c) => !c.pass).map((c) => `- ${c.criterion}: ${c.reason}`),
  ];
  const notes = v.notes.map((n) => `- ${n}`);
  return [failed.length ? `Must fix:\n${failed.join("\n")}` : "", notes.length ? `Notes (not required):\n${notes.join("\n")}` : ""].filter(Boolean).join("\n\n");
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
