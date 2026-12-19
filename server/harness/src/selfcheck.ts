// T-54b worker eyes (research R2, RS-0): the worker runs, plays and looks at
// its own change before it may finish. Three tools, all through the game's
// engine adapter, so every Godot run goes through the sandbox (T-26c's
// launcher, kind "worker" since T-26e: no network, no secrets, only the
// worker's copy and the tool output folder writable):
//
// - check(): the quick build check (import plus whole-project load); returns
//   the error lines.
// - run_demo(): replays the worker's input demo exactly as the playtest gate
//   does (same loader, same replayer); returns every expectation's measured
//   value against the expected one and the marked frames. on: "base" replays
//   the same demo on the game before the change (the demo must fail there).
// - screenshot(t_ms, inputs?): one frame plus a likelyBlank pixel stat.
//
// The ledger (what each tool saw, on which tree) is kept here, in the harness,
// never by the model: finishBlock() says why the worker may not finish yet,
// and the harness rejects a finish back to the worker until it is clean. The
// worker's own run is evidence, never a pass: the gates still judge.
import { copyFileSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { demoFile, isMechanicTask, loadDemo, MAX_DEMO_MS, validTaskId, type Demo } from "../../gates/src/demo.ts";
import { readPng, type Pixels } from "../../gates/src/png.ts";
import type { EngineAdapter } from "../../engines/types.ts";
import type { DemoReport } from "../../gates/src/types.ts";
import { createWorkerCopy, treeHash } from "./workspace.ts";

/** Tool calls one attempt may make (research R2: about 12). */
export const MAX_TOOL_CALLS = 12;

export interface SelfCheckOptions {
  engine: EngineAdapter;
  /** The worker's copy (what the tools run). */
  copyDir: string;
  /** The game before the change (run_demo on: "base"). Never written to: base runs use a scratch copy. */
  baseDir: string;
  /** Where tool runs write (logs, frames, the base scratch copy). Must be a sandbox-writable place (under /tmp in the image). */
  outDir: string;
  taskId?: string;
  /** Does the task need a demo (a mechanic task with a task id)? A demo the worker wrote is required to pass either way. */
  needsDemo: boolean;
  maxCalls?: number;
  log?: (line: string) => void;
}

export interface CheckToolResult {
  /** True when the tool itself could not run (INFRA_ERROR): not the worker's fault, never blocks the finish. */
  infra?: boolean;
  ok: boolean;
  /** Error lines from the run (at most 20). */
  errors: string[];
  steps: { name: string; ok: boolean }[];
  calls: CallsLeft;
}

export interface ExpectationOutcome {
  label: string;
  ok: boolean;
  /** The replayer's measurement against the expected value, in its words. */
  detail: string;
}

export interface DemoToolResult {
  /** True when the replay itself could not run (INFRA_ERROR). */
  infra?: boolean;
  ok: boolean;
  on: "copy" | "base";
  /** The demo file, relative to the game. */
  file?: string;
  /** Why the demo could not run (missing, invalid, unsupported). */
  error?: string;
  passed: number;
  failed: number;
  results: ExpectationOutcome[];
  /** Absolute PNG paths: the marked shots, then the contact sheet. */
  frames: string[];
  errors: string[];
  /** on "base": plain words on what the base run means. */
  meaning?: string;
  calls: CallsLeft;
}

export interface ScreenshotToolResult {
  ok: boolean;
  path?: string;
  likelyBlank?: boolean;
  /** Distinct colours seen (capped at 64). */
  colours?: number;
  /** Share of the frame in its most common colour, 0 to 1. */
  topShare?: number;
  error?: string;
  calls: CallsLeft;
}

export interface CallsLeft {
  used: number;
  max: number;
}

interface Seen {
  ok: boolean;
  tree: string;
}

/** What the attempt's own runs showed, for the attempt record and the gates' log. */
export interface SelfCheckEvidence {
  calls: number;
  check?: { ok: boolean; current: boolean };
  demo?: { ok: boolean; current: boolean };
  base?: { failed: boolean };
  screenshots: number;
  /** Why a finish would be refused now (undefined: it would be accepted). */
  blocked?: string;
}

export class SelfCheck {
  private calls = 0;
  private runs = 0;
  private lastCheck?: Seen & { errors: string[]; infra?: string };
  private lastDemo?: Seen & { failedLabels: string[]; infra?: string };
  private baseRun?: { failed: boolean };
  private shots = 0;
  readonly maxCalls: number;

  constructor(private o: SelfCheckOptions) {
    this.maxCalls = o.maxCalls ?? MAX_TOOL_CALLS;
  }

  private get log() {
    return this.o.log ?? (() => {});
  }

  /** Can this engine replay demos? Without it the demo rule does not apply. */
  get canDemo(): boolean {
    return !!this.o.engine.supports.runHeadless && typeof this.o.engine.runDemo === "function";
  }

  private left(): CallsLeft {
    return { used: this.calls, max: this.maxCalls };
  }

  /** Counts a call; returns a refusal when the cap is used up. */
  private take(tool: string): string | undefined {
    if (this.calls >= this.maxCalls) {
      this.log(`[tools] ${tool} refused: ${this.maxCalls} calls used`);
      return `All ${this.maxCalls} tool calls of this attempt are used. Finish now if check() is clean and run_demo() passes on your latest files; otherwise say what is left.`;
    }
    this.calls++;
    return undefined;
  }

  private dir(name: string): string {
    const d = join(this.o.outDir, `${String(++this.runs).padStart(2, "0")}-${name}`);
    mkdirSync(d, { recursive: true });
    return d;
  }

  async check(): Promise<CheckToolResult> {
    const refused = this.take("check");
    if (refused) return { ok: false, errors: [refused], steps: [], calls: this.left() };
    return this.runCheck();
  }

  private async runCheck(): Promise<CheckToolResult> {
    let r: Awaited<ReturnType<EngineAdapter["check"]>>;
    try {
      r = await this.o.engine.check(this.o.copyDir, this.dir("check"));
    } catch (e) {
      return this.checkInfra(`the check could not run: ${(e as Error).message}`);
    }
    const errors = errorLines(r.logTail);
    // A failed check with not one error line is the machine, not the game (sweep 50231179263): an infrastructure failure.
    if (!r.ok && errors.length === 0) {
      const step = r.steps.filter((s) => !s.ok).map((s) => s.name).join(", ") || "unknown step";
      return this.checkInfra(`the check failed at ${step} with no error line (an infrastructure failure, not your code)`);
    }
    // The tree after the run: an import may add files of its own (Godot's .uid files), and they are part of the change.
    const tree = treeHash(this.o.copyDir);
    const ok = r.ok && errors.length === 0;
    this.lastCheck = { ok, tree, errors };
    this.log(`[tools] check: ${ok ? "clean" : `${errors.length || "failed"} error line(s)`}`);
    return { ok, errors: ok ? [] : errors.length ? errors : [`The check failed: ${r.steps.filter((s) => !s.ok).map((s) => s.name).join(", ") || "unknown step"}.`], steps: r.steps, calls: this.left() };
  }

  /** INFRA_ERROR: the tool itself could not run. Recorded, never held against the worker: the finish is not blocked and the gates judge. */
  private checkInfra(why: string): CheckToolResult {
    this.lastCheck = { ok: false, tree: treeHash(this.o.copyDir), errors: [], infra: why };
    this.log(`[tools] check: infra_error: ${why}`);
    return { ok: false, infra: true, errors: [`The check tool could not run (${why}). This is an infrastructure failure: do not change code for it; finish when your change is done.`], steps: [], calls: this.left() };
  }

  async runDemo(on: "copy" | "base" = "copy"): Promise<DemoToolResult> {
    const empty = (error: string): DemoToolResult => ({ ok: false, on, error, passed: 0, failed: 0, results: [], frames: [], errors: [], calls: this.left() });
    const refused = this.take("run_demo");
    if (refused) return empty(refused);
    if (!this.canDemo) return empty(`The ${this.o.engine.label} adapter cannot replay input demos; check() is the only requirement.`);
    const id = this.o.taskId;
    if (!id || !validTaskId(id)) return empty("This task has no task id, so it has no demo file.");
    const file = demoFile(this.o.copyDir, id);
    const rel = relative(this.o.copyDir, file);
    if (!existsSync(file)) return empty(`No demo yet: write ${rel} first (format in your instructions).`);
    const loaded = loadDemo(file, this.o.copyDir);
    if (!loaded.ok) return empty(`The demo ${rel} is invalid: ${loaded.error}.`);

    let dir = this.o.copyDir;
    const out = this.dir(on === "base" ? "demo-base" : "demo");
    if (on === "base") {
      // The base never runs in place (it may be the live game): a scratch copy plus the demo.
      dir = createWorkerCopy(this.o.baseDir, join(out, "base"));
      mkdirSync(dirname(join(dir, rel)), { recursive: true });
      copyFileSync(file, join(dir, rel));
      const prep = await this.o.engine.check(dir, join(out, "base-check"));
      if (!prep.ok) this.log(`[tools] run_demo base: the base did not import cleanly (${errorLines(prep.logTail)[0] ?? "no error line"})`);
    } else if (this.lastCheck?.tree !== treeHash(this.o.copyDir)) {
      // A replay needs the project imported (else missing-import error spam): run the check first, as the gates do.
      await this.runCheck();
    }
    let report: DemoReport;
    try {
      report = await this.o.engine.runDemo!(dir, join(out, "run"), loaded.demo, join(dir, rel));
    } catch (e) {
      const why = `the demo could not run: ${(e as Error).message}`;
      if (on === "copy") this.lastDemo = { ok: false, tree: treeHash(this.o.copyDir), failedLabels: [], infra: why };
      this.log(`[tools] run_demo${on === "base" ? " base" : ""}: infra_error: ${why}`);
      return { ...empty(`${why} (an infrastructure failure, not your code)`), infra: true };
    }
    const d = report.demo;
    const results = d.results.map((x) => ({ label: x.label, ok: x.ok, detail: x.detail }));
    const frames = d.screenshots.filter((p) => existsSync(p));
    const errors = (report.errors ?? []).slice(0, 10);
    if (on === "base") {
      this.baseRun = { failed: !report.ok };
      if (dir !== this.o.copyDir) rmSync(join(dir, ".godot"), { recursive: true, force: true });
      this.log(`[tools] run_demo base: ${report.ok ? "PASSES on the base (the demo proves nothing yet)" : "fails on the base (good)"}`);
      return {
        ok: report.ok, on, file: rel, passed: d.passed, failed: d.failed, results, frames, errors, calls: this.left(),
        meaning: report.ok
          ? "Every expectation already passes on the game BEFORE your change: the demo proves nothing. Check something only the new mechanic does (the mutant check)."
          : "Good: the demo fails on the game before your change, so it can prove the change.",
      };
    }
    const tree = treeHash(this.o.copyDir);
    this.lastDemo = { ok: report.ok, tree, failedLabels: results.filter((x) => !x.ok).map((x) => x.label) };
    this.log(`[tools] run_demo: ${d.passed}/${d.passed + d.failed} expectations pass${report.ok ? "" : `: ${report.reason}`}`);
    return { ok: report.ok, on, file: rel, passed: d.passed, failed: d.failed, results, frames, errors, calls: this.left(), ...(report.ok ? {} : { error: report.reason }) };
  }

  async screenshot(tMs: number, inputs: Demo["inputs"] = []): Promise<ScreenshotToolResult> {
    const refused = this.take("screenshot");
    if (refused) return { ok: false, error: refused, calls: this.left() };
    if (!this.canDemo) return { ok: false, error: `The ${this.o.engine.label} adapter cannot take timed screenshots.`, calls: this.left() };
    const t = Math.max(0, Math.min(MAX_DEMO_MS - 100, Math.round(tMs)));
    const demo: Demo = {
      version: 1,
      duration_ms: Math.max(100, t + 100),
      inputs: inputs.filter((i) => i.t_ms <= t + 100),
      shots: [{ t_ms: t, label: "screenshot" }],
      // The replayer needs one expectation: a count that is always true.
      expect: [{ label: "frame taken", subject: "group", group: "bp_screenshot_only", t_ms: t, op: "ge", value: 0 }],
    };
    if (this.lastCheck?.tree !== treeHash(this.o.copyDir)) await this.runCheck();
    const out = this.dir("screenshot");
    let report: DemoReport;
    try {
      report = await this.o.engine.runDemo!(this.o.copyDir, join(out, "run"), demo, join(out, "screenshot.json"));
    } catch (e) {
      const why = `the screenshot could not run: ${(e as Error).message}`;
      this.log(`[tools] screenshot: infra_error: ${why}`);
      return { ok: false, error: `${why} (an infrastructure failure, not your code)`, calls: this.left() };
    }
    const shot = report.demo.screenshots.find((p) => p !== report.demo.sequence && existsSync(p));
    if (!shot) return { ok: false, error: report.reason || "No frame was written (the game did not render).", calls: this.left() };
    this.shots++;
    const stat = blankStat(readPngSafe(shot));
    this.log(`[tools] screenshot at ${t} ms: ${stat.likelyBlank ? "likely blank" : `${stat.colours} colours`}`);
    return { ok: true, path: shot, ...stat, calls: this.left() };
  }

  /** Why the worker may not finish yet, or undefined when it may. */
  finishBlock(): string | undefined {
    const tree = treeHash(this.o.copyDir);
    if (!this.lastCheck) return "You have not run check() yet. Run it, fix every error line it returns, and only then finish.";
    // INFRA_ERROR: a tool that cannot reach the engine never blocks; the gates (which have their own checks) judge.
    if (this.lastCheck.infra) return undefined;
    if (this.lastCheck.tree !== tree) return "Files changed since your last check(). Run check() again on the latest files before you finish.";
    if (!this.lastCheck.ok) return `check() still reports errors:\n- ${this.lastCheck.errors.slice(0, 6).join("\n- ")}\nFix them, run check() again, then finish.`;
    if (!this.demoRequired()) return undefined;
    const rel = this.o.taskId ? `.buildparty/demos/${this.o.taskId}.json` : "the demo";
    if (this.lastDemo?.infra) return undefined;
    if (!this.lastDemo) return `This task needs a passing input demo. Write ${rel} if you have not, run run_demo(), and finish only when every expectation passes.`;
    if (this.lastDemo.tree !== tree) return "Files changed since your last run_demo(). Run it again on the latest files before you finish.";
    if (!this.lastDemo.ok) return `run_demo() still fails: ${this.lastDemo.failedLabels.slice(0, 4).map((l) => `"${l}"`).join(", ") || "the replay did not pass"}. Fix the game (not the expectation), run it again, then finish.`;
    return undefined;
  }

  /** A demo must pass when the task needs one, or when the worker wrote one (a failing demo would fail the playtest gate anyway). */
  private demoRequired(): boolean {
    if (!this.canDemo || !this.o.taskId || !validTaskId(this.o.taskId)) return false;
    return this.o.needsDemo || existsSync(demoFile(this.o.copyDir, this.o.taskId));
  }

  /** Whether the call cap is used up (a refused finish then cannot be fixed in this attempt). */
  get exhausted(): boolean {
    return this.calls >= this.maxCalls;
  }

  evidence(): SelfCheckEvidence {
    const tree = treeHash(this.o.copyDir);
    return {
      calls: this.calls,
      ...(this.lastCheck ? { check: { ok: this.lastCheck.ok, current: this.lastCheck.tree === tree } } : {}),
      ...(this.lastDemo ? { demo: { ok: this.lastDemo.ok, current: this.lastDemo.tree === tree } } : {}),
      ...(this.baseRun ? { base: this.baseRun } : {}),
      screenshots: this.shots,
      blocked: this.finishBlock(),
    };
  }
}

/** Does this task need an input demo (T-08c's rule: a task id and a mechanic)? */
export function taskNeedsDemo(task: string, taskId?: string, mechanic?: boolean): boolean {
  if (!taskId) return false;
  return mechanic ?? isMechanicTask(task);
}

const ERROR = /^(SCRIPT ERROR|Parse Error|ERROR:|USER ERROR|USER SCRIPT ERROR)/;
/** Godot's leak report after quit: not an error (same rule as the gates and scripts/ci/lib.sh). */
const EXIT_LEAK = /^ERROR: \d+ resources still in use at exit( \(run with --verbose for details\)\.)?\s*$/;

/** Error lines of a run log, each with its "at: res://..." location when Godot gave one. At most 20. */
export function errorLines(log = ""): string[] {
  const lines = log.replace(/\u001b\[[0-9;]*m/g, "").split("\n").map((l) => l.trim());
  const out: string[] = [];
  for (let i = 0; i < lines.length && out.length < 20; i++) {
    if (!ERROR.test(lines[i]) || EXIT_LEAK.test(lines[i])) continue;
    const at = lines[i + 1]?.match(/^at: .*?\((res:\/\/[^)]+)\)/)?.[1];
    const line = (at ? `${lines[i]} (at ${at})` : lines[i]).slice(0, 300);
    if (!out.includes(line)) out.push(line);
  }
  return out;
}

function readPngSafe(file: string): Pixels | undefined {
  try {
    return readPng(file);
  } catch {
    return undefined;
  }
}

/** likelyBlank: a frame with almost one colour (godot-mcp-runtime's blank-frame stat, R2). */
export function blankStat(px: Pixels | undefined): { likelyBlank: boolean; colours: number; topShare: number } {
  if (!px || !px.width || !px.height) return { likelyBlank: true, colours: 0, topShare: 1 };
  const counts = new Map<number, number>();
  const n = px.width * px.height;
  // Every 7th pixel is plenty for a stat (and keeps a 1080p frame fast).
  let sampled = 0;
  for (let i = 0; i < n; i += 7) {
    const c = (px.rgb[i * 3] << 16) | (px.rgb[i * 3 + 1] << 8) | px.rgb[i * 3 + 2];
    counts.set(c, (counts.get(c) ?? 0) + 1);
    sampled++;
  }
  const top = Math.max(...counts.values());
  const topShare = top / Math.max(1, sampled);
  const colours = Math.min(64, counts.size);
  return { likelyBlank: colours <= 2 || topShare >= 0.97, colours, topShare: Math.round(topShare * 1000) / 1000 };
}
