// Real and fake wiring for studioNew. Real: Sonnet/Opus flow, the T-05
// harness (Opus lead, Sonnet workers) with the T-07 gates (Godot build check,
// headless playtest, Claude reviewer). Fake: no model, no Godot, $0.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { ClaudeModel } from "../../flow/src/model.ts";
import { GodotChecks } from "../../harness/src/checks.ts";
import { ClaudeJudge, ClaudeLead, ClaudeWorker } from "../../harness/src/claude.ts";
import { FakeChecks, FakeJudge, FakeLead, FakeWorker } from "../../harness/src/fake.ts";
import { runHarness } from "../../harness/src/harness.ts";
import { FakePlaytester, FakeReviewer } from "../../gates/src/fake.ts";
import { GatePipeline } from "../../gates/src/pipeline.ts";
import { GodotPlaytester } from "../../gates/src/playtest.ts";
import { ClaudeReviewer } from "../../gates/src/reviewer.ts";
import type { HarnessCall, StudioDeps } from "./studio.ts";

export function liveDeps(opts: { quick?: boolean; allowUnisolated?: boolean } = {}): StudioDeps {
  let checks: GodotChecks | undefined;
  return {
    model: new ClaudeModel(),
    harness: async (c: HarnessCall) => {
      if (!checks) {
        checks = new GodotChecks({ allowUnisolated: opts.allowUnisolated, mode: opts.quick === false ? "check" : "import" });
        checks.prepare(c.gameDir, { templates: opts.quick === false });
      }
      const gates = new GatePipeline({ build: checks, playtest: new GodotPlaytester(checks), reviewer: new ClaudeReviewer() });
      return runHarness(
        { gameDir: c.gameDir, task: c.task, acceptance: c.acceptance, maxAttempts: c.attempts, caps: c.caps, artifactsDir: c.artifactsDir },
        { lead: new ClaudeLead(), worker: new ClaudeWorker(), judge: new ClaudeJudge(), checks, gates },
      );
    },
  };
}

/** No model, no Godot: each task "passes" by writing a note into the game. */
export function fakeDeps(opts: { failTask?: RegExp } = {}): StudioDeps {
  return {
    model: undefined,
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
