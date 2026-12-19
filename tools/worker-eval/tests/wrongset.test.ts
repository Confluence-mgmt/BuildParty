// T-92: the wrong-change set exported as a sweep folder T-93's replay reads,
// and its scoring (dry: a fake verifier, fixed replay rows; no Godot).
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { COPY_META, findReplayAttempts, PATCH_FILE, rebuildCopy } from "../src/replay.ts";
import { loadBases, loadTasks } from "../src/tasks.ts";
import type { VerifierResult } from "../src/verify.ts";
import { exportSet, MANIFEST, scoreSet, setSummary, type SetManifest } from "../src/wrongset.ts";

// The T-92 attempts of plat-run-faster (the T-95 held-out ones are scored on their own).
const T92 = ["reference", "noop-", "regression-"];
const verdict = (pass: boolean): VerifierResult => ({ pass, reason: pass ? "all checks passed" : "1 check failed", passed: 1, failed: pass ? 0 : 1, results: [], exit: 0, timedOut: false, errors: [], ms: 1 });
// The fake verifier passes the reference only: every other attempt folder of plat-run-faster is a wrong one.
const byFolder = (refAttempt: number) => async (_t: unknown, game: string) => verdict(game.includes(`/attempt-${refAttempt}/`));

test("export: a sweep folder the replay reads, every copy stored as a patch that rebuilds it", async () => {
  const out = mkdtempSync(join(tmpdir(), "bp-set-"));
  const lines: string[] = [];
  const code = await exportSet({ out, tasks: ["plat-run-faster"], attempts: T92, verify: byFolder(1), log: (l) => lines.push(l) });
  assert.equal(code, 0, lines.join("\n"));
  const m = JSON.parse(readFileSync(join(out, MANIFEST), "utf8")) as SetManifest;
  assert.deepEqual(m.entries.map((e) => [e.attempt, e.slug, e.expect, e.verifierPass]), [
    [1, "reference", "correct", true], [2, "noop-unused", "wrong", false], [3, "regression-jump", "wrong", false],
  ]);
  assert.deepEqual(m.labelMismatches, []);
  const rows = findReplayAttempts(out);
  assert.equal(rows.length, 3);
  assert.ok(rows.every((r) => r.gated && !r.original.accepted), "gated (gate-input.json), never accepted before");
  assert.deepEqual(rows.map((r) => r.verifierPass), [true, false, false]);
  const [task] = loadTasks(["plat-run-faster"]);
  for (const n of [1, 2, 3]) {
    const bundle = join(out, task.id, "harness", `attempt-${n}`, "bundle");
    assert.ok(existsSync(join(bundle, PATCH_FILE)) && existsSync(join(bundle, COPY_META)) && existsSync(join(bundle, "gate-input.json")));
    const scratch = mkdtempSync(join(tmpdir(), "bp-set-rebuild-"));
    const rb = rebuildCopy(task, loadBases(), bundle, join(scratch, "start", task.base), join(scratch, `a${n}`, task.base));
    assert.equal(rb.error, undefined, `attempt ${n}: ${rb.error}`);
    // The demo travels with the copy.
    assert.ok(existsSync(join(rb.copy!, ".buildparty/demos/plat-run-faster.json")), `attempt ${n} lost its demo`);
  }
  assert.ok(!existsSync(join(out, task.id, "work")), "work copies are dropped once stored as patches");
});

test("export: a verifier that disagrees with a label fails the set", async () => {
  const out = mkdtempSync(join(tmpdir(), "bp-set-"));
  const lines: string[] = [];
  assert.equal(await exportSet({ out, tasks: ["plat-run-faster"], attempts: T92, verify: async () => verdict(true), log: (l) => lines.push(l) }), 1);
  const m = JSON.parse(readFileSync(join(out, MANIFEST), "utf8")) as SetManifest;
  assert.equal(m.labelMismatches.length, 2);
  assert.ok(lines.some((l) => /LABEL MISMATCH plat-run-faster\/noop-unused/.test(l)));
});

const entry = (attempt: number, slug: string, expect: "correct" | "wrong", flaw?: "partial" | "no-op") =>
  ({ task: "t", kind: "tuning", attempt, slug, expect, ...(flaw ? { flaw } : {}), verifierPass: expect === "correct" });

test("score: precision, recall, losses by gate, catches by flaw, flaky and missing attempts", () => {
  const manifest: SetManifest = {
    version: 1, labelMismatches: [],
    entries: [entry(1, "reference", "correct"), entry(2, "w-partial", "wrong", "partial"), entry(3, "w-noop", "wrong", "no-op"), entry(4, "w-noop2", "wrong", "no-op"), entry(5, "gone", "wrong", "no-op")],
  };
  const runs = (...a: (string | true)[]) => a.map((x) => (x === true ? { accepted: true, judgeAssumed: true } : { accepted: false, failedGate: x, judgeAssumed: false }));
  const s = scoreSet(manifest, [
    { task: "t", attempt: 1, runs: runs(true, "playtest") },
    { task: "t", attempt: 2, runs: runs(true, true) },
    { task: "t", attempt: 3, runs: runs("playtest", "playtest") },
    { task: "t", attempt: 4, runs: runs("build") },
    { task: "t", attempt: 5, error: "patch did not apply" },
  ]);
  assert.deepEqual([s.attempts, s.correct, s.wrong], [4, 1, 3]);
  assert.deepEqual([s.gates.tp, s.gates.fp, s.gates.fn, s.gates.tn], [1, 1, 0, 2]);
  assert.equal(s.gates.precision, 0.5);
  assert.equal(s.gates.recall, 1);
  assert.equal(s.passAll.recall, 0, "the reference was rejected on its second run");
  assert.deepEqual(s.flaky, ["t/reference"]);
  assert.deepEqual(s.trueRejects, { playtest: 1, build: 1 });
  assert.deepEqual(s.byFlaw, { partial: { wrong: 1, caught: 0 }, "no-op": { wrong: 2, caught: 2 } });
  assert.deepEqual(s.falseAccepts, ["t/w-partial (partial)"]);
  assert.deepEqual(s.notReplayed, ["t/gone (patch did not apply)"]);
  const md = setSummary(s);
  assert.match(md, /\*\*Precision 50%, recall 100%\*\*/);
  assert.match(md, /\| no-op \| 2 \| 2 of 2 \|/);
});

test("the chain: export, T-93's replay with fake gates, then the set's score", async () => {
  const { replayRun } = await import("../src/replay.ts");
  const { scoreSetRun } = await import("../src/wrongset.ts");
  const run = mkdtempSync(join(tmpdir(), "bp-set-chain-"));
  assert.equal(await exportSet({ out: run, tasks: ["plat-run-faster"], attempts: T92, verify: byFolder(1), log: () => {} }), 0);
  const seen: { demo: boolean; taskId?: string; mechanic?: boolean; acceptance: string[] }[] = [];
  const gatesFor = () => ({
    run: async (input: { copyDir: string; taskId?: string; mechanic?: boolean; acceptance: string[] }) => {
      seen.push({ demo: existsSync(join(input.copyDir, ".buildparty/demos/plat-run-faster.json")), taskId: input.taskId, mechanic: input.mechanic, acceptance: input.acceptance });
      // Fake gates: accept everything but the no-op.
      const noop = readFileSync(join(input.copyDir, "kit/player.gd"), "utf8").includes("velocity.x = _input_x * SPEED\n");
      return noop
        ? { accepted: false, failedGate: "playtest" as const, reason: "demo passes on the base", gates: [], screenshots: [], usage: { costUsd: 0, turns: 0 } }
        : { accepted: true, gates: [], screenshots: [], usage: { costUsd: 0, turns: 0 } };
    },
  });
  const replay = join(run, "replay-out");
  assert.equal(await replayRun({ run, out: replay, gatesFor: gatesFor as never }), 0);
  assert.equal(seen.length, 3);
  const [task] = loadTasks(["plat-run-faster"]);
  for (const s of seen) {
    assert.ok(s.demo, "the demo is in the rebuilt copy");
    assert.equal(s.taskId, task.id);
    assert.equal(s.mechanic, task.mechanic);
    assert.ok(s.acceptance.length > 0 && s.acceptance.every((l) => /^(demo|shot|probe|test|visible): /.test(l)), "gate input from gate-input.json");
  }
  const lines: string[] = [];
  assert.equal(scoreSetRun({ run, replay, log: (l) => lines.push(l) }), 0, lines.join("\n"));
  const score = JSON.parse(readFileSync(join(replay, "set-score.json"), "utf8"));
  assert.deepEqual([score.gates.tp, score.gates.fp, score.gates.fn, score.gates.tn], [1, 1, 0, 1]);
  assert.deepEqual(score.byFlaw, { "no-op": { wrong: 1, caught: 1 }, regression: { wrong: 1, caught: 0 } });

  // An attempt with no replay row: the score fails.
  const rf = join(replay, "replay.json");
  const r = JSON.parse(readFileSync(rf, "utf8"));
  r.rows = r.rows.filter((x: { attempt: number }) => x.attempt !== 2);
  writeFileSync(rf, JSON.stringify(r));
  assert.equal(scoreSetRun({ run, replay, log: () => {} }), 1);
});

test("export never clears a folder that is not an earlier export", async () => {
  const out = mkdtempSync(join(tmpdir(), "bp-set-guard-"));
  writeFileSync(join(out, "keep.txt"), "not a set");
  assert.equal(await exportSet({ out, tasks: ["plat-run-faster"], attempts: T92, verify: byFolder(1), log: () => {} }), 2);
  assert.ok(existsSync(join(out, "keep.txt")));
});
