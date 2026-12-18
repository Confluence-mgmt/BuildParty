// The sweep plumbing with the real harness loop and fakes (dry, $0): the
// worker never reaches the hidden check, every attempt's kept copy gets the
// verifier, and the docs rows are written.
import assert from "node:assert/strict";
import * as fsSync from "node:fs";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { FakeChecks, FakeJudge, FakeLead, FakeWorker } from "../../../server/harness/src/fake.ts";
import { runHarness, RecordingGates, RecordingReviewer } from "../src/engine.ts";
import { GatePipeline } from "../../../server/gates/src/pipeline.ts";
import { FakePlaytester, FakeReviewer } from "../../../server/gates/src/fake.ts";
import { prepareBase } from "../src/bases.ts";
import { RESULTS_HEADER } from "../src/metrics.ts";
import { appendResults, appendSpend, evaluateTask } from "../src/run.ts";
import { findBundles, compare } from "../src/rejudge.ts";
import { loadBases, loadTasks } from "../src/tasks.ts";
import type { VerifierResult } from "../src/verify.ts";

const [task] = loadTasks(["plat-coin-value"]);

test("a sweep task: hidden check out of reach, verifier per kept attempt, bundles for re-judging", async () => {
  const root = mkdtempSync(join(tmpdir(), "bp-eval-run-"));
  const game = prepareBase(task, loadBases(), join(root, "game", task.base));
  // Attempt 1 tries to read the hidden check (the guard refuses: it is outside
  // the copy) and changes the wrong thing; attempt 2 makes the reference edit.
  const worker = new FakeWorker([
    (t) => {
      t.write("NOTES.txt", "x");
      t.read(task.check);
    },
    (t) => t.edit("kit/coin.gd", "body.coins += 1", "body.coins += 2"),
  ]);
  let call = 0;
  const reviewer = new RecordingReviewer(new FakeReviewer());
  const pipeline = new GatePipeline({
    build: new FakeChecks(),
    playtest: new FakePlaytester((_c, out) => {
      fsSync.mkdirSync(out, { recursive: true });
      const shot = join(out, "shot.png");
      writeFileSync(shot, "png");
      return { ok: true, reason: "fake", checks: [], seconds: 10, frames: 300, errors: [], screenshots: [shot], probes: [], logPath: join(out, "p.log"), logTail: "" };
    }),
    reviewer,
  });
  const gates = new RecordingGates(pipeline, reviewer);
  const result = await runHarness(
    { gameDir: game, task: task.request, taskId: task.id, acceptance: ["demo: one coin adds 2"], mechanic: false, artifactsDir: join(root, "harness"), workRoot: join(root, "work"), keepCopies: true, merge: false },
    { lead: new FakeLead(), worker, judge: new FakeJudge(), checks: new FakeChecks(), gates: { run: async (i) => (call++ === 0 ? { accepted: false, failedGate: "reviewer", reason: "wrong", gates: [{ gate: "reviewer", ok: false, reason: "wrong" }], screenshots: [], usage: { costUsd: 0, turns: 0 } } : gates.run(i)) } },
  );
  assert.equal(worker.denied.length, 1, "the guard refused the read of the hidden check");
  assert.match(worker.denied[0], /outside|copy|not allowed|denied/i);
  const seen: string[] = [];
  const fakeVerify = async (_t: unknown, dir: string, out: string): Promise<VerifierResult> => {
    seen.push(dir);
    const pass = readFileSync(join(dir, "kit/coin.gd"), "utf8").includes("body.coins += 2");
    const v = { pass, reason: pass ? "all 3 checks passed" : "1 of 3 checks failed", passed: pass ? 3 : 2, failed: pass ? 0 : 1, results: [], exit: 0, timedOut: false, errors: [], ms: 1 };
    const { mkdirSync } = await import("node:fs");
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, "verifier.json"), JSON.stringify(v));
    return v;
  };
  const te = await evaluateTask(task, result, 12, (n) => join(root, "work", `attempt-${n}`, task.base), fakeVerify);
  assert.equal(result.status, "passed", result.error ?? result.failureReport);
  assert.equal(te.attempts.length, 2, JSON.stringify(result.attempts.map((a) => [a.outcome, a.failedGate, a.gates, a.changedFiles])));
  assert.equal(seen.length, 2, "the verifier ran on both kept copies");
  assert.deepEqual(te.attempts.map((a) => [a.accepted, a.verifierPass, a.failedGate]), [[false, false, "reviewer"], [true, true, undefined]]);
  assert.equal(te.pass, true);
  assert.equal(te.solved, true);
  assert.equal(te.attempts[1].reviewed, true);
  // Attempt 2 reached the (recording) reviewer: its bundle can be re-judged.
  const inRun = findBundles(mkRunLayout(root));
  assert.equal(inRun.length, 1);
  assert.equal(inRun[0].attempt, 2);
  assert.equal(inRun[0].verifierPass, true);
  const input = JSON.parse(readFileSync(join(inRun[0].dir, "reviewer-input.json"), "utf8"));
  assert.deepEqual(input.screenshots, ["images/01-shot.png"], "images are copied into the bundle, paths relative");
  assert.equal(readFileSync(join(inRun[0].dir, input.screenshots[0]), "utf8"), "png");
  const c = compare(inRun.map((r) => ({ ...r, pass: false, costUsd: 0.1 })));
  assert.equal(c.flipped, 1);
  assert.equal(c.after.recall, 0);
});

/** findBundles reads <run>/<task>/harness/attempt-n/bundle: link this test's folders into that shape. */
function mkRunLayout(root: string): string {
  const run = mkdtempSync(join(tmpdir(), "bp-eval-runlayout-"));
  const { mkdirSync, symlinkSync } = fsSync;
  mkdirSync(join(run, task.id), { recursive: true });
  symlinkSync(join(root, "harness"), join(run, task.id, "harness"));
  return run;
}

test("docs rows: results table and spend log rows go inside their tables", () => {
  const dir = mkdtempSync(join(tmpdir(), "bp-eval-docs-"));
  const results = join(dir, "results.md");
  writeFileSync(results, `# Results\n\n${RESULTS_HEADER}\n| old |\n\nNotes below.\n`);
  appendResults("| r |", results);
  assert.match(readFileSync(results, "utf8"), /\| old \|\n\| r \|\n\nNotes below\.\n$/);
  assert.throws(() => appendResults("| r |", join(dir, "missing.md")));
  const spend = join(dir, "spend.md");
  writeFileSync(spend, "# Live spend log\n\n| Date | Suite | Task | Cost (USD) | Result |\n|---|---|---|---|---|\n| 2026-12-17 | studio | T-08b | 13.78 | x |\n\n**Total metered: $52.19**\n");
  appendSpend({ date: "2026-12-18", suite: "worker-eval", task: "T-54 sweep", usd: 9.876, result: "pass@1 20%" }, spend);
  appendSpend({ date: "2026-12-18", suite: "reviewer-rejudge", task: "T-54", usd: 1, result: "a | b" }, spend);
  const s = readFileSync(spend, "utf8");
  assert.match(s, /\| 13\.78 \| x \|\n\| 2026-12-18 \| worker-eval \| T-54 sweep \| 9\.88 \| pass@1 20% \|\n\| 2026-12-18 \| reviewer-rejudge \| T-54 \| 1\.00 \| a \/ b \|\n\n\*\*Total/);
  const fresh = join(dir, "new.md");
  appendSpend({ date: "d", suite: "s", task: "t", usd: 0, result: "r" }, fresh);
  assert.match(readFileSync(fresh, "utf8"), /^\| Date \| Suite \| Task \| Cost \(USD\) \| Result \|\n\|---\|---\|---\|---\|---\|\n\| d \|/);
});
