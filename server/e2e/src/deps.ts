// Real and fake wiring for studioNew. Real: Sonnet/Opus flow, the T-05
// harness (Opus lead, Sonnet workers) with the T-07 gates (Godot build check,
// headless playtest, Claude reviewer). Fake: no model, no Godot, $0.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { ClaudeModel } from "../../flow/src/model.ts";
import { GodotChecks } from "../../harness/src/checks.ts";
import { ClaudeJudge, ClaudeLead, ClaudeWorker } from "../../harness/src/claude.ts";
import { FakeChecks, FakeJudge, FakeLead, FakeWorker } from "../../harness/src/fake.ts";
import { runHarness } from "../../harness/src/harness.ts";
import { createWorkerCopy } from "../../harness/src/workspace.ts";
import { FakePlaytester, FakeReviewer, PaletteReviewer } from "../../gates/src/fake.ts";
import { GatePipeline } from "../../gates/src/pipeline.ts";
import { GodotPlaytester } from "../../gates/src/playtest.ts";
import { ClaudeReviewer } from "../../gates/src/reviewer.ts";
import type { HarnessCall, StudioDeps } from "./studio.ts";

export function liveDeps(opts: { quick?: boolean; allowUnisolated?: boolean } = {}): StudioDeps {
  let checks: GodotChecks | undefined;
  const ready = (gameDir: string): GodotChecks => {
    if (!checks) {
      checks = new GodotChecks({ allowUnisolated: opts.allowUnisolated, mode: opts.quick === false ? "check" : "import" });
      checks.prepare(gameDir, { templates: opts.quick === false });
    }
    return checks;
  };
  return {
    model: new ClaudeModel(),
    baseline: liveBaseline(opts),
    harness: async (c: HarnessCall) => {
      const checks = ready(c.gameDir);
      const gates = new GatePipeline({ build: checks, playtest: new GodotPlaytester(checks), reviewer: new ClaudeReviewer() });
      return runHarness(
        { gameDir: c.gameDir, task: c.task, acceptance: c.acceptance, maxAttempts: c.attempts, caps: c.caps, artifactsDir: c.artifactsDir },
        { lead: new ClaudeLead(), worker: new ClaudeWorker(), judge: new ClaudeJudge(), checks, gates },
      );
    },
  };
}

/**
 * The full build check (import, GUT, Web export, screenshot) and the playtest
 * on the kit as copied, with the rule-based palette reviewer: real Godot, no
 * model, $0. Used by live runs and by --fake dry runs.
 */
export function liveBaseline(opts: { allowUnisolated?: boolean } = {}): NonNullable<StudioDeps["baseline"]> {
  return async (gameDir: string, outDir: string) => {
    const ch = new GodotChecks({ allowUnisolated: opts.allowUnisolated, mode: "check" });
    ch.prepare(gameDir, { templates: true });
    const gates = new GatePipeline({ build: ch, playtest: new GodotPlaytester(ch), reviewer: new PaletteReviewer() });
    const copy = createWorkerCopy(gameDir, join(mkdtempSync(join(tmpdir(), "bp-baseline-")), basename(gameDir)));
    const r = await gates.run({
      task: "baseline: the kit as copied", acceptance: ["The kit starts and the player can move"], gameDir, copyDir: copy, outDir,
    });
    const failed = r.failedGate;
    // The palette reviewer only compares colours; the kit's own look is not judged here.
    if (!failed || failed === "reviewer") return { ok: true, reason: failed ? "build and playtest pass (palette differs)" : undefined };
    return { ok: false, reason: `${failed} gate: ${r.reason ?? ""}`, details: r.logTail };
  };
}

/** No model, no Godot: each task "passes" by writing a note into the game. */
export function fakeDeps(opts: { failTask?: RegExp; baselineFails?: string } = {}): StudioDeps {
  return {
    model: undefined,
    baseline: async () =>
      opts.baselineFails ? { ok: false, reason: opts.baselineFails, details: "ERROR: res://main.gd:3 parse error" } : { ok: true },
    harness: async (c: HarnessCall) => {
      const fail = opts.failTask?.test(c.task) ?? false;
      const fc = new FakeChecks();
      const gates = new GatePipeline({
        build: fc,
        playtest: new FakePlaytester((_copy, out) => ({
          ok: true, reason: "fake playtest", checks: [], seconds: 10, frames: 300, errors: [], screenshots: [], probes: [],
          logPath: join(out, "playtest.log"), logTail: "",
        })),
        reviewer: new FakeReviewer(() => !fail),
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
