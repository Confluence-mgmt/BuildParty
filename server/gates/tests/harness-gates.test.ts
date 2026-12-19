// The harness with the gates: gate order build, playtest, reviewer, merge; a
// rejection names its gate, sends the debugger feedback to the next worker,
// and nothing merges; a later pass merges and records the fix.
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { FakeChecks, FakeJudge, FakeLead, FakeWorker, PNG_1PX } from "../../harness/src/fake.ts";
import { runHarness } from "../../harness/src/harness.ts";
import { readEntries } from "../src/debuglog.ts";
import { FakePlaytester, FakeReviewer } from "../src/fake.ts";
import { GatePipeline } from "../src/pipeline.ts";
import type { PlaytestReport } from "../src/types.ts";
import { baseGame, REPO } from "./fixtures.ts";

function playtestFor(crashes: (copyDir: string) => boolean) {
  return new FakePlaytester((copyDir, out): PlaytestReport => {
    mkdirSync(out, { recursive: true });
    const shot = join(out, "shot-1.png");
    writeFileSync(shot, Buffer.from(PNG_1PX, "base64"));
    const bad = crashes(copyDir);
    const reason = bad ? "The game crashed after about 5 s of play (exit code 134)." : "Played 10 s.";
    return {
      ok: !bad, reason, seconds: bad ? 5 : 10, frames: 150, errors: [], screenshots: [shot], probes: [],
      checks: [{ name: "no-crash", ok: !bad, detail: reason }], logPath: join(out, "playtest.log"), logTail: bad ? "Aborted" : "",
    };
  });
}

function setup() {
  const g = baseGame();
  const debugLog = join(g.root, "debug-log.md");
  copyFileSync(join(REPO, "docs/debug-log.md"), debugLog);
  return { g, debugLog };
}

const harnessOpts = (g: ReturnType<typeof baseGame>) => ({ gameDir: g.game, task: "add a timer", artifactsDir: g.out, workRoot: g.work });

test("rejected at playtest, then fixed: feedback names the gate, the fix merges and is recorded", async () => {
  const { g, debugLog } = setup();
  const worker = new FakeWorker([
    (t) => t.write("timer.gd", "extends Node\n# crashes\n"),
    (t) => t.write("timer.gd", "extends Node\n# fixed\n"),
  ]);
  const gates = new GatePipeline(
    { build: new FakeChecks(), playtest: playtestFor((c) => readFileSync(join(c, "timer.gd"), "utf8").includes("crashes")), reviewer: new FakeReviewer() },
    { debugLog, recordFixes: true },
  );
  const judge = new FakeJudge();
  const before = readEntries(debugLog);
  const r = await runHarness(harnessOpts(g), { lead: new FakeLead(), worker, judge, checks: new FakeChecks(), gates });
  assert.equal(r.status, "passed", r.failureReport);
  assert.equal(r.attempts[0].outcome, "playtest_failed");
  assert.equal(r.attempts[0].failedGate, "playtest");
  assert.deepEqual(r.attempts[0].gates!.map((x) => `${x.gate}:${x.skipped ? "skip" : x.ok}`), ["build:true", "playtest:false", "reviewer:skip", "merge:skip"]);
  assert.match(worker.calls[1].feedback!, /^Rejected at the playtest gate: The game crashed/);
  assert.match(worker.calls[1].feedback!, /How to fix it:/);
  assert.equal(r.attempts[1].outcome, "passed");
  assert.equal(r.merged, true);
  assert.match(readFileSync(join(g.game, "timer.gd"), "utf8"), /fixed/);
  assert.equal(judge.calls.length, 0, "the gates replace the T-05 judge");
  // The crash matches seeded entry D-004, so its count goes up instead of a new row.
  const d4 = readEntries(debugLog).find((e) => e.id === "D-004")!;
  assert.equal(d4.count, before.find((e) => e.id === "D-004")!.count + 1, "the verified fix is counted in the debug log");
  assert.equal(readEntries(debugLog).length, before.length, "no duplicate row for a known signature");
});

test("rejected every time: no merge, and the result names the failing gate", async () => {
  const { g, debugLog } = setup();
  // T-54b: each round changes the file (a repair round that changes nothing is not re-judged).
  const worker = new FakeWorker([(t, i) => t.write("look.gd", `extends Node\n# round ${i.attempt}\n`)]);
  const gates = new GatePipeline(
    { build: new FakeChecks(), playtest: playtestFor(() => false), reviewer: new FakeReviewer(() => false) },
    { debugLog, recordFixes: true },
  );
  const before = readFileSync(debugLog, "utf8");
  const r = await runHarness(harnessOpts(g), { lead: new FakeLead(), worker, judge: new FakeJudge(), checks: new FakeChecks(), gates });
  assert.equal(r.status, "failed");
  assert.equal(r.merged, false);
  assert.equal(r.failedGate, "reviewer");
  assert.ok(r.attempts.every((a) => a.outcome === "judge_failed" && a.failedGate === "reviewer"));
  assert.match(r.failureReport!, /at the reviewer gate/);
  assert.equal(readFileSync(debugLog, "utf8"), before, "nothing recorded without a verified fix");
});

test("a fix for a failure no entry knows adds a new debug-log row", async () => {
  const { g, debugLog } = setup();
  const worker = new FakeWorker([(t) => t.write("x.gd", "bad"), (t) => t.write("x.gd", "good")]);
  const reason = "The game stopped responding after about 7 s of play (timed out).";
  const playtest = new FakePlaytester((c, out): PlaytestReport => {
    const bad = readFileSync(join(c, "x.gd"), "utf8") === "bad";
    return {
      ok: !bad, reason: bad ? reason : "ok", seconds: 7, frames: 1, errors: [], screenshots: [], probes: [], checks: [],
      logPath: join(out, "p.log"), logTail: "",
    };
  });
  const gates = new GatePipeline({ build: new FakeChecks(), playtest, reviewer: new FakeReviewer() }, { debugLog, recordFixes: true });
  const before = readEntries(debugLog).length;
  const r = await runHarness(harnessOpts(g), { lead: new FakeLead(), worker, judge: new FakeJudge(), checks: new FakeChecks(), gates });
  assert.equal(r.status, "passed", r.failureReport);
  const after = readEntries(debugLog);
  assert.equal(after.length, before + 1);
  const row = after.at(-1)!;
  assert.equal(row.stage, "playtest");
  assert.match("The game stopped responding after about 12 s of play (timed out).", new RegExp(row.signature), "the new signature generalises numbers");
});

test("a build failure is rejected at build and the playtester never runs", async () => {
  const { g } = setup();
  const playtest = playtestFor(() => false);
  const gates = new GatePipeline({ build: new FakeChecks(() => "import"), playtest, reviewer: new FakeReviewer() });
  const r = await runHarness({ ...harnessOpts(g), maxAttempts: 1 }, {
    lead: new FakeLead(), worker: new FakeWorker([(t) => t.write("a.gd", "x")]), judge: new FakeJudge(), checks: new FakeChecks(), gates,
  });
  assert.equal(r.failedGate, "build");
  assert.equal(r.attempts[0].outcome, "checks_failed");
  assert.equal(playtest.calls.length, 0);
});
