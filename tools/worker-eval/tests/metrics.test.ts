// pass@1, solve rate and gate/reviewer agreement (dry).
import assert from "node:assert/strict";
import { test } from "node:test";
import { agreement, RESULTS_HEADER, resultsRow, summaryMarkdown, sweepMetrics, type TaskEval } from "../src/metrics.ts";

const t = (id: string, kind: string, attempts: TaskEval["attempts"], accepted: boolean, cost = 0.5): TaskEval => ({
  id, base: "platformer", kind, accepted, pass: accepted && attempts.at(-1)?.verifierPass === true, solved: attempts.at(-1)?.verifierPass === true,
  costUsd: cost, turns: 10, seconds: 120, attempts, failedGate: accepted ? undefined : attempts.at(-1)?.failedGate, reason: accepted ? undefined : "nope",
});

test("agreement: precision and recall of 'accepted' against 'verifier passed'", () => {
  const a = agreement([
    { predicted: true, actual: true }, { predicted: true, actual: false },
    { predicted: false, actual: true }, { predicted: false, actual: true }, { predicted: false, actual: false },
  ]);
  assert.deepEqual([a.tp, a.fp, a.fn, a.tn], [1, 1, 2, 1]);
  assert.equal(a.precision, 0.5);
  assert.equal(a.recall, 0.333);
  assert.equal(agreement([]).precision, null);
});

test("sweep: pass@1 needs an accept AND a verifier pass; solved ignores the gates", () => {
  const tasks = [
    t("a", "mechanic", [{ attempt: 1, accepted: true, reviewed: true, reviewerPass: true, verifierPass: true }], true),
    // Accepted but wrong: a false accept (counts against precision, not pass@1).
    t("b", "tuning", [{ attempt: 1, accepted: true, reviewed: true, reviewerPass: true, verifierPass: false }], true),
    // Right but rejected twice by the reviewer, then the playtest: a false reject.
    t("c", "ui", [
      { attempt: 1, accepted: false, failedGate: "reviewer", reviewed: true, reviewerPass: false, verifierPass: true },
      { attempt: 2, accepted: false, failedGate: "playtest", reviewed: false, verifierPass: false },
    ], false),
    t("d", "ui", [{ attempt: 1, accepted: false, failedGate: "worker", reviewed: false, verifierPass: false }], false),
  ];
  const m = sweepMetrics(tasks);
  assert.equal(m.pass1, 0.25);
  assert.equal(m.solved, 0.25);
  assert.equal(m.accepted, 0.5);
  assert.deepEqual([m.gates.tp, m.gates.fp, m.gates.fn, m.gates.tn], [1, 1, 1, 2]);
  assert.deepEqual([m.reviewer.n, m.reviewer.precision, m.reviewer.recall], [3, 0.5, 0.5]);
  assert.deepEqual(m.failedGates, { playtest: 1, worker: 1 });
  assert.deepEqual(m.byKind.ui, { tasks: 2, pass1: 0 });
  assert.equal(m.costUsd, 2);
  const row = resultsRow(m, { date: "2026-12-18", run: "r1", label: "baseline", model: "default", effort: "default", commit: "abc1234" });
  assert.equal(row.split("|").length, RESULTS_HEADER.split("\n")[0].split("|").length, "row has one cell per header column");
  assert.match(row, /\*\*25%\*\*/);
  const md = summaryMarkdown(m, tasks, "t");
  assert.match(md, /\| c \| platformer \| ui \| no \| no \| 2 \| playtest: nope/);
});
