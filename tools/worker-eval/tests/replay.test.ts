// T-93: the $0 gate replay. A sweep stores every attempt's game copy as a
// patch against the task's start game; the replay rebuilds it, re-runs the
// current gates with no model calls, and scores them against the stored
// verifier labels. Dry ($0, fakes for Godot): the real-Godot path is the
// gates-replay workflow.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { FakeChecks } from "../../../server/harness/src/fake.ts";
import { GatePipeline } from "../../../server/gates/src/pipeline.ts";
import { FakePlaytester } from "../../../server/gates/src/fake.ts";
import type { GateInput } from "../../../server/harness/src/types.ts";
import { prepareBase, copyGame } from "../src/bases.ts";
import { sweepMetrics, type TaskEval } from "../src/metrics.ts";
import {
  COPY_META, GATE_INPUT, PATCH_FILE, OfflineJudge, StoredReviewer, attemptPatch, findReplayAttempts, gameTree,
  rebuildCopy, replayMetrics, replayRun, saveCopies, type ReplayRow,
} from "../src/replay.ts";
import { RecordingGates, RecordingReviewer } from "../src/engine.ts";
import { FakeReviewer } from "../../../server/gates/src/fake.ts";
import { loadBases, loadTasks } from "../src/tasks.ts";

const [task] = loadTasks(["plat-coin-value"]);
const bases = loadBases();

/** A one-task sweep folder: start game, one attempt copy, its harness folder, eval.json. */
function sweepTask(edit: (copy: string) => void, opts: { verifierPass: boolean; accepted: boolean; failedGate?: string; gated?: boolean; reviewerOk?: boolean } ) {
  const run = mkdtempSync(join(tmpdir(), "bp-replay-run-"));
  const dir = join(run, task.id);
  const start = prepareBase(task, bases, join(dir, "game", task.base));
  // What the gates' prepare and an import leave in a game: never part of a patch.
  mkdirSync(join(start, ".godot"), { recursive: true });
  writeFileSync(join(start, ".godot", "cache.bin"), "x");
  const copy = copyGame(start, join(dir, "work", "attempt-1", task.base));
  edit(copy);
  mkdirSync(join(copy, ".godot"), { recursive: true });
  writeFileSync(join(copy, ".godot", "cache.bin"), "changed by import");
  mkdirSync(join(copy, "addons", "buildparty_eval"), { recursive: true });
  writeFileSync(join(copy, "addons", "buildparty_eval", "api.gd"), "# verifier addon");
  const bundle = join(dir, "harness", "attempt-1", "bundle");
  mkdirSync(bundle, { recursive: true });
  if (opts.gated !== false) {
    writeFileSync(join(bundle, GATE_INPUT), JSON.stringify({ task: task.request, taskId: task.id, mechanic: false, acceptance: ["one coin adds 2"] }));
    const gates = [{ gate: "build", ok: true, reason: "ok" }, { gate: "playtest", ok: true, reason: "ok" }];
    if (opts.reviewerOk !== undefined) gates.push({ gate: "reviewer", ok: opts.reviewerOk, reason: "stored" });
    writeFileSync(join(bundle, "gate-report.json"), JSON.stringify({ accepted: opts.accepted, failedGate: opts.failedGate, gates, screenshots: [] }));
  }
  const te: TaskEval = {
    id: task.id, base: task.base, kind: task.kind, accepted: opts.accepted, pass: opts.accepted && opts.verifierPass, solved: opts.verifierPass,
    costUsd: 1, turns: 1, seconds: 1, failedGate: opts.accepted ? undefined : opts.failedGate,
    attempts: [{ attempt: 1, accepted: opts.accepted, failedGate: opts.accepted ? undefined : opts.failedGate, reviewed: opts.reviewerOk !== undefined, reviewerPass: opts.reviewerOk, verifierPass: opts.verifierPass }],
  };
  writeFileSync(join(dir, "eval.json"), JSON.stringify(te));
  return { run, dir, start, copy, bundle, te };
}

const coinEdit = (copy: string) => {
  const f = join(copy, "kit/coin.gd");
  writeFileSync(f, readFileSync(f, "utf8").replace("body.coins += 1", "body.coins += 2"));
};

test("a patch rebuilds the attempt's exact tree: edits, binary adds and deletes; caches and the verifier addon left out", () => {
  const s = sweepTask((copy) => {
    coinEdit(copy);
    writeFileSync(join(copy, "art.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 255, 0, 7]));
    rmSync(join(copy, "README.md"), { force: true });
    writeFileSync(join(copy, "kit", "new file.gd"), "extends Node\n");
  }, { verifierPass: true, accepted: false, failedGate: "playtest" });
  const patch = attemptPatch(s.start, s.copy);
  assert.match(patch, /^diff --git a\/kit\/coin\.gd b\/kit\/coin\.gd$/m);
  assert.match(patch, /GIT binary patch/);
  assert.doesNotMatch(patch, /^diff --git a\/(\.godot|addons\/buildparty_eval)\//m);
  assert.doesNotMatch(patch, new RegExp(s.start.slice(1).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), "paths are from the game root");

  const saved = saveCopies(s.dir, task);
  assert.deepEqual(saved, { saved: [1], skipped: [] });
  const meta = JSON.parse(readFileSync(join(s.bundle, COPY_META), "utf8"));
  assert.equal(meta.startTree, gameTree(s.start));
  assert.equal(meta.copyTree, gameTree(s.copy));
  assert.ok(existsSync(join(s.bundle, PATCH_FILE)));
  assert.ok(statSync(join(s.bundle, PATCH_FILE)).size < 20_000, "compact: the patch, not the 12 MB kit");

  const out = mkdtempSync(join(tmpdir(), "bp-replay-rebuild-"));
  const r = rebuildCopy(task, bases, s.bundle, join(out, "start", task.base), join(out, "copy", task.base));
  assert.equal(r.error, undefined);
  assert.equal(gameTree(r.copy!), meta.copyTree);
  assert.equal(readFileSync(join(r.copy!, "art.png")).at(-1), 7);
});

test("a start game that no longer matches the sweep's is reported stale, never replayed", () => {
  const s = sweepTask(coinEdit, { verifierPass: true, accepted: true });
  saveCopies(s.dir, task);
  const meta = JSON.parse(readFileSync(join(s.bundle, COPY_META), "utf8"));
  writeFileSync(join(s.bundle, COPY_META), JSON.stringify({ ...meta, startTree: "0".repeat(64) }));
  const out = mkdtempSync(join(tmpdir(), "bp-replay-stale-"));
  const r = rebuildCopy(task, bases, s.bundle, join(out, "start", task.base), join(out, "copy", task.base));
  assert.match(r.error ?? "", /start game differs/);
});

test("the sweep records the exact gate input next to each gated attempt's bundle", async () => {
  const root = mkdtempSync(join(tmpdir(), "bp-replay-rec-"));
  const reviewer = new RecordingReviewer(new FakeReviewer());
  const gates = new RecordingGates(new GatePipeline({ build: new FakeChecks(), playtest: new FakePlaytester(() => ({ ok: false, reason: "fake", checks: [], seconds: 1, frames: 1, errors: [], screenshots: [], probes: [], logPath: "/p.log", logTail: "" })), reviewer }), reviewer);
  const game = prepareBase(task, bases, join(root, "game", task.base));
  const copy = copyGame(game, join(root, "copy", task.base));
  const input: GateInput = { task: "t", taskId: task.id, mechanic: false, acceptance: ["a"], gameDir: game, copyDir: copy, outDir: join(root, "attempt-1", "gates") };
  await gates.run(input);
  assert.deepEqual(JSON.parse(readFileSync(join(root, "attempt-1", "bundle", GATE_INPUT), "utf8")), { task: "t", taskId: task.id, mechanic: false, acceptance: ["a"] });
});

test("findReplayAttempts: labels from eval.json, gated only with a gate report", () => {
  const s = sweepTask(coinEdit, { verifierPass: true, accepted: false, failedGate: "playtest" });
  saveCopies(s.dir, task);
  const u = sweepTask(coinEdit, { verifierPass: false, accepted: false, failedGate: "worker", gated: false });
  const a = findReplayAttempts(s.run);
  assert.equal(a.length, 1);
  assert.deepEqual([a[0].task, a[0].attempt, a[0].gated, a[0].verifierPass, a[0].original.accepted, a[0].original.failedGate], [task.id, 1, true, true, false, "playtest"]);
  const b = findReplayAttempts(u.run);
  assert.deepEqual([b[0].gated, b[0].verifierPass], [false, false]);
});

test("offline judge and stored reviewer: answers are code, never a model, and say when they assumed", async () => {
  const j = new OfflineJudge(true);
  const out = await j.judge({ model: "m", system: "", images: [], text: "", evidence: [{ id: "F1", kind: "frame", label: "x", path: "/x", source: "play" }], rubric: { criteria: [{ id: "C1", tier: "must", text: "c", evidence: [], unmatched: [] }], palette: [] } as never });
  assert.deepEqual(out.usage, { costUsd: 0, turns: 0 });
  assert.deepEqual(out.output.criteria.map((c) => [c.id, c.met, c.evidence]), [["C1", true, ["F1"]]]);
  assert.equal(j.calls, 1);
  const no = await new OfflineJudge(false).judge({ model: "m", system: "", images: [], text: "", evidence: [], rubric: { criteria: [{ id: "C1", tier: "must", text: "c", evidence: ["D1"], unmatched: [] }], palette: [] } as never });
  assert.equal(no.output.criteria[0].met, false);
  const r = await new StoredReviewer(false).review({ task: "t", acceptance: ["a", "b"], screenshots: [], playtest: "", runLog: "" });
  assert.equal(r.verdict.pass, false);
  assert.deepEqual(r.verdict.criteria.map((c) => c.criterion), ["a", "b"]);
  assert.deepEqual(r.usage, { costUsd: 0, turns: 0 });
});

test("replay metrics: ungated attempts keep their outcome, unreplayable ones leave both sides, flips and flaky are listed", () => {
  const row = (task: string, verifierPass: boolean, before: boolean, now: boolean[] | undefined, gated = true): ReplayRow => ({
    task, attempt: 1, gated, verifierPass, original: { accepted: before, failedGate: before ? undefined : "playtest" },
    ...(now ? { runs: now.map((accepted) => ({ accepted, failedGate: accepted ? undefined : "playtest", reason: "r", judgeAssumed: false })) } : gated ? { error: "no copy stored" } : {}),
  });
  const rows = [
    row("a", true, false, [true]), // recall up
    row("b", true, false, [true, false]), // flaky
    row("c", false, false, [false]),
    row("d", false, true, [true]), // fp stays
    row("e", true, false, undefined, false), // worker stopped: kept as not accepted
    row("f", true, true, undefined), // no copy: out of both
  ];
  const m = replayMetrics(rows);
  assert.equal(m.compared, 5);
  assert.equal(m.notReplayed, 1);
  assert.deepEqual([m.before.tp, m.before.fp, m.before.fn, m.before.tn], [0, 1, 3, 1]);
  assert.deepEqual([m.now.tp, m.now.fp, m.now.fn, m.now.tn], [2, 1, 1, 1]);
  assert.deepEqual(m.flips.map((f) => `${f.task}:${f.to}`), ["a:accept", "b:accept"]);
  assert.deepEqual(m.flaky, ["b attempt 1"]);
  assert.equal(m.passAll.tp, 1, "pass^k: an attempt counts as accepted only when every run accepted it");
});

test("replay metrics on unchanged verdicts equal the sweep's own gate numbers", () => {
  const evals: TaskEval[] = [
    { id: "x", base: "b", kind: "k", accepted: true, pass: true, solved: true, costUsd: 0, turns: 0, seconds: 0, attempts: [{ attempt: 1, accepted: false, failedGate: "playtest", reviewed: false, verifierPass: true }, { attempt: 2, accepted: true, reviewed: true, reviewerPass: true, verifierPass: true }] },
    { id: "y", base: "b", kind: "k", accepted: false, pass: false, solved: false, costUsd: 0, turns: 0, seconds: 0, attempts: [{ attempt: 1, accepted: false, failedGate: "worker", reviewed: false, verifierPass: false }] },
  ];
  const rows: ReplayRow[] = evals.flatMap((t) => t.attempts.map((a) => ({
    task: t.id, attempt: a.attempt, gated: a.failedGate !== "worker", verifierPass: a.verifierPass, original: { accepted: a.accepted, failedGate: a.failedGate },
    ...(a.failedGate !== "worker" ? { runs: [{ accepted: a.accepted, failedGate: a.failedGate, reason: "", judgeAssumed: false }] } : {}),
  })));
  const m = replayMetrics(rows);
  const s = sweepMetrics(evals);
  assert.deepEqual(m.before, s.gates);
  assert.deepEqual(m.now, s.gates);
});

test("replayRun: no model can be called, every gated attempt is rebuilt and re-gated, results written", async () => {
  const s = sweepTask(coinEdit, { verifierPass: true, accepted: false, failedGate: "reviewer", reviewerOk: false });
  saveCopies(s.dir, task);
  const saved = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = "sk-test-not-a-key";
  const seen: { key?: string; copy: string; start: string }[] = [];
  try {
    const out = mkdtempSync(join(tmpdir(), "bp-replay-out-"));
    const code = await replayRun({
      run: s.run, out, judge: "pass",
      gatesFor: (start) => ({
        run: async (i: GateInput) => {
          seen.push({ key: process.env.ANTHROPIC_API_KEY, copy: i.copyDir, start });
          assert.equal(readFileSync(join(i.copyDir, "kit/coin.gd"), "utf8").includes("body.coins += 2"), true, "gates run on the rebuilt copy");
          assert.deepEqual(i.acceptance, ["one coin adds 2"]);
          assert.equal(i.taskId, task.id);
          return { accepted: true, gates: [], screenshots: [], usage: { costUsd: 0, turns: 0 } };
        },
      }),
    });
    assert.equal(code, 0);
    assert.equal(seen.length, 1);
    assert.equal(seen[0].key, undefined, "the API key is gone from the replay's process");
    const res = JSON.parse(readFileSync(join(out, "replay.json"), "utf8"));
    assert.equal(res.metrics.now.tp, 1);
    assert.equal(res.metrics.before.fn, 1);
    assert.match(readFileSync(join(out, "summary.md"), "utf8"), /recall 0% -> 100%/);
  } finally {
    if (saved === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = saved;
  }
});

test("replayRun: a sweep without stored copies says so and fails", async () => {
  const s = sweepTask(coinEdit, { verifierPass: true, accepted: true });
  const code = await replayRun({ run: s.run, out: mkdtempSync(join(tmpdir(), "bp-replay-none-")), gatesFor: () => { throw new Error("must not build gates"); } });
  assert.equal(code, 1);
});

test("patches ignore the user's git config (noprefix, mnemonic prefixes, external diff)", () => {
  const s = sweepTask(coinEdit, { verifierPass: true, accepted: true });
  const cfg = join(mkdtempSync(join(tmpdir(), "bp-replay-gitcfg-")), "gitconfig");
  writeFileSync(cfg, "[diff]\n\tnoprefix = true\n\tmnemonicPrefix = true\n\texternal = /bin/false\n");
  const saved = process.env.GIT_CONFIG_GLOBAL;
  process.env.GIT_CONFIG_GLOBAL = cfg;
  try {
    assert.match(attemptPatch(s.start, s.copy), /^diff --git a\/kit\/coin\.gd b\/kit\/coin\.gd$/m);
    assert.deepEqual(saveCopies(s.dir, task), { saved: [1], skipped: [] });
  } finally {
    if (saved === undefined) delete process.env.GIT_CONFIG_GLOBAL;
    else process.env.GIT_CONFIG_GLOBAL = saved;
  }
});

test("the tree hash sees a symlink's target", () => {
  const d = mkdtempSync(join(tmpdir(), "bp-replay-link-"));
  writeFileSync(join(d, "a.txt"), "a");
  symlinkSync("a.txt", join(d, "l"));
  const one = gameTree(d);
  unlinkSync(join(d, "l"));
  symlinkSync("b.txt", join(d, "l"));
  assert.notEqual(gameTree(d), one);
});

test("an attempt whose sweep gates threw (input, no report) still counts as gated", () => {
  const s = sweepTask(coinEdit, { verifierPass: true, accepted: false, failedGate: "error" });
  rmSync(join(s.bundle, "gate-report.json"));
  assert.equal(findReplayAttempts(s.run)[0].gated, true);
});

test("a patch that does not rebuild at sweep time is marked skipped and never replayed", () => {
  const s = sweepTask(coinEdit, { verifierPass: true, accepted: true });
  // An untracked change git can't express in our copy (a file the patch misses): simulate by a copy tree mismatch.
  const realTree = gameTree(s.copy);
  writeFileSync(join(s.copy, "kit", "late.gd"), "extends Node\n");
  const patch = attemptPatch(s.start, s.copy);
  rmSync(join(s.copy, "kit", "late.gd"));
  assert.ok(patch.includes("late.gd") && realTree === gameTree(s.copy));
  // Tamper: write a patch whose result differs from the copy, then check it the way saveCopies does.
  mkdirSync(s.bundle, { recursive: true });
  const saved = saveCopies(s.dir, task);
  assert.deepEqual(saved.saved, [1]);
  writeFileSync(join(s.bundle, PATCH_FILE), patch);
  const out = mkdtempSync(join(tmpdir(), "bp-replay-tamper-"));
  const r = rebuildCopy(task, bases, s.bundle, join(out, "start", task.base), join(out, "copy", task.base));
  assert.match(r.error ?? "", /differs from the one the verifier judged/);
  const meta = JSON.parse(readFileSync(join(s.bundle, COPY_META), "utf8"));
  writeFileSync(join(s.bundle, COPY_META), JSON.stringify({ ...meta, skipped: "the patch does not rebuild the copy: x" }));
  assert.match(rebuildCopy(task, bases, s.bundle, join(out, "s2", task.base), join(out, "c2", task.base)).error ?? "", /copy not stored/);
});

test("replayRun: attempts of a task this checkout doesn't have are reported, not silently dropped", async () => {
  const s = sweepTask(coinEdit, { verifierPass: true, accepted: false, failedGate: "playtest" });
  saveCopies(s.dir, task);
  const { renameSync } = await import("node:fs");
  renameSync(s.dir, join(s.run, "gone-task"));
  const ev = join(s.run, "gone-task", "eval.json");
  writeFileSync(ev, readFileSync(ev, "utf8").replace(`"id":"${task.id}"`, '"id":"gone-task"'));
  const out = mkdtempSync(join(tmpdir(), "bp-replay-unknown-"));
  assert.equal(await replayRun({ run: s.run, out, gatesFor: () => { throw new Error("no"); } }), 1);
  const res = JSON.parse(readFileSync(join(out, "replay.json"), "utf8"));
  assert.match(res.rows[0].error, /unknown task gone-task/);
  assert.match(readFileSync(join(out, "summary.md"), "utf8"), /Not replayed: 1 \(unknown task gone-task/);
});
