// Real and fake wiring for studioNew. Real: Sonnet/Opus flow, the T-05
// harness (Opus lead, Sonnet workers) with the T-07 gates (Godot build check,
// headless playtest, Claude reviewer). Fake: no model, no Godot, $0.
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { ClaudeModel } from "../../flow/src/model.ts";
import { getEngine } from "../../engines/registry.ts";
import type { EngineAdapter, EngineChecks } from "../../engines/types.ts";
import { ClaudeJudge, ClaudeLead, ClaudeWorker } from "../../harness/src/claude.ts";
import { FakeChecks, FakeJudge, FakeLead, FakeWorker } from "../../harness/src/fake.ts";
import { runHarness } from "../../harness/src/harness.ts";
import { createWorkerCopy } from "../../harness/src/workspace.ts";
import { FakePlaytester, FakeReviewer } from "../../gates/src/fake.ts";
import { codeFirstJudge } from "../../gates/src/evidence.ts";
import { GatePipeline } from "../../gates/src/pipeline.ts";
import { ClaudeReviewer } from "../../gates/src/reviewer.ts";
import type { HarnessCall, StudioDeps } from "./studio.ts";

function playtesterOf(engine: EngineAdapter, checks: EngineChecks) {
  if (!engine.playtester) throw new Error(`${engine.label} has no headless playtest`);
  return engine.playtester(checks);
}

export function liveDeps(opts: { quick?: boolean; allowUnisolated?: boolean } = {}): StudioDeps {
  // T-34: the studio makes Godot games (plan.json engine "godot"); the adapter supplies checks and playtester.
  const engine = getEngine("godot");
  let checks: EngineChecks | undefined;
  const ready = (gameDir: string): EngineChecks => {
    if (!checks) {
      checks = engine.checks({ allowUnisolated: opts.allowUnisolated, quick: opts.quick !== false });
      checks.prepare?.(gameDir, { templates: opts.quick === false });
    }
    return checks;
  };
  // T-54c: resolved once, so a bad BP_REVIEWER fails before any paid step.
  const judge = codeFirstJudge();
  return {
    model: new ClaudeModel(),
    baseline: liveBaseline(opts),
    harness: async (c: HarnessCall) => {
      const checks = ready(c.gameDir);
      // T-54b: live runs record verified fixes in docs/debug-log.md.
      // T-54c: the code-first verdict by default; BP_REVIEWER=classic keeps the classic reviewer.
      const gates = new GatePipeline({ build: checks, playtest: playtesterOf(engine, checks), reviewer: new ClaudeReviewer(), judge }, { recordFixes: true });
      return runHarness(
        { gameDir: c.gameDir, task: c.task, taskId: c.taskId, mechanic: c.mechanic, acceptance: c.acceptance, maxAttempts: c.attempts, caps: c.caps, artifactsDir: c.artifactsDir },
        { lead: new ClaudeLead(), worker: new ClaudeWorker(), judge: new ClaudeJudge(), checks, gates },
      );
    },
  };
}

/** Small reports worth keeping from the baseline's scratch folder (no exports, no Godot home). */
const KEEP = /\.(log|txt|json|md|png)$/;
const KEEP_MAX_BYTES = 2 * 1024 * 1024;

function copyReports(from: string, to: string): void {
  if (!existsSync(from)) return;
  for (const name of readdirSync(from)) {
    if (name === "web" || name === "home" || name === ".godot") continue;
    const src = join(from, name);
    const st = lstatSync(src);
    if (st.isSymbolicLink()) continue;
    if (st.isDirectory()) copyReports(src, join(to, name));
    else if (KEEP.test(name) && st.size <= KEEP_MAX_BYTES) {
      mkdirSync(to, { recursive: true });
      copyFileSync(src, join(to, name));
    }
  }
}

/** Builds the gates the baseline runs; tests inject fakes. */
export type BaselineGates = (gameDir: string) => GatePipeline;

/**
 * The full build check (import, GUT, Web export, screenshot) and the playtest
 * on the kit as copied: real Godot, no model, $0. Used by live runs and by
 * --fake dry runs.
 *
 * Deliberately stricter than the task gates, which run quick "import" mode:
 * the run ends with a Web export, so a kit whose GUT tests or export fail
 * cannot give a green play link however good the tasks are.
 *
 * Everything runs in a scratch folder that is removed afterwards; only small
 * reports (logs, JSON, screenshots) are copied into outDir, so the run
 * artifact does not carry a second Web export.
 */
export function liveBaseline(opts: { allowUnisolated?: boolean } = {}, makeGates?: BaselineGates): NonNullable<StudioDeps["baseline"]> {
  const make: BaselineGates = makeGates ?? ((gameDir) => {
    const engine = getEngine("godot");
    const ch = engine.checks({ allowUnisolated: opts.allowUnisolated });
    ch.prepare?.(gameDir, { templates: true });
    // The kit's own look is not judged here: a reviewer that always passes, free, and never decodes images.
    return new GatePipeline({ build: ch, playtest: playtesterOf(engine, ch), reviewer: new FakeReviewer(() => true, { costUsd: 0, turns: 0 }) });
  });
  return async (gameDir: string, outDir: string) => {
    const scratch = mkdtempSync(join(tmpdir(), "bp-baseline-"));
    try {
      const gates = make(gameDir);
      const copy = createWorkerCopy(gameDir, join(scratch, basename(gameDir)));
      const work = join(scratch, "out");
      let r;
      try {
        r = await gates.run({
          task: "baseline: the kit as copied", acceptance: ["The kit starts and the player can move"], gameDir, copyDir: copy, outDir: work,
        });
      } finally {
        copyReports(work, outDir);
      }
      const failed = r.failedGate;
      if (!failed || failed === "reviewer") return { ok: true };
      return { ok: false, reason: `${failed} gate: ${r.reason ?? ""}`, details: r.logTail };
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  };
}

/** No model, no Godot: each task "passes" by writing a note into the game. */
export function fakeDeps(opts: { failTask?: RegExp; buildFails?: string; baselineFails?: string } = {}): StudioDeps {
  return {
    model: undefined,
    baseline: async () =>
      opts.baselineFails ? { ok: false, reason: opts.baselineFails, details: "ERROR: res://main.gd:3 parse error" } : { ok: true },
    harness: async (c: HarnessCall) => {
      const fail = opts.failTask?.test(c.task) ?? false;
      // buildFails: matched tasks fail the build gate with this log; otherwise the reviewer rejects them.
      const fc = new FakeChecks(() => (fail && opts.buildFails ? opts.buildFails : undefined));
      const gates = new GatePipeline({
        build: fc,
        playtest: new FakePlaytester((_copy, out) => ({
          ok: true, reason: "fake playtest", checks: [], seconds: 10, frames: 300, errors: [], screenshots: [], probes: [],
          logPath: join(out, "playtest.log"), logTail: "",
        })),
        reviewer: new FakeReviewer(() => !fail || !!opts.buildFails),
      });
      return runHarness(
        { gameDir: c.gameDir, task: c.task, acceptance: c.acceptance, maxAttempts: c.attempts, caps: c.caps, artifactsDir: c.artifactsDir },
        {
          lead: new FakeLead(),
          worker: new FakeWorker([(t) => t.write("STUDIO_FAKE.txt", `fake worker: ${c.task.split("\n")[0]}\n`)]),
          judge: new FakeJudge(),
          checks: fc,
          gates,
        },
      );
    },
  };
}

export function writeJson(path: string, v: unknown): void {
  writeFileSync(path, JSON.stringify(v, null, 2) + "\n");
}
