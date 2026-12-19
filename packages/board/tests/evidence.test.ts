// T-47 item 6: a task's result carries its evidence on the Board (diff summary,
// demo frames, which workers ran it) and its live progress line; rework clears
// the old result's record with its gates.
import { test } from "node:test";
import assert from "node:assert/strict";
import { addTask, approvePlan, setTaskStatus } from "../src/index.ts";
import { err, ok, party, withPlan } from "./helpers.ts";

const task = { id: "co-1", laneId: "combat", title: "Make the slime slower", acceptance: ["the slime moves slower"], agent: "lane:combat" };
const pass = { build: "pass", playtest: "pass", reviewer: "pass" } as const;
const evidence = { mode: "real" as const, frames: ["/play/jumpy/evidence/co-1/01-demo-1.png"], demo: { passed: 2, failed: 0 }, files: 1 };

test("T-47: done carries the changes and the evidence; progress updates in place", () => {
  let s = ok(addTask(ok(approvePlan(withPlan(party()), { actorId: "m1" })).state, { task })).state;
  s = ok(setTaskStatus(s, { taskId: "co-1", status: "doing", progress: { pct: 30, line: "Writing the slime's walk code" } })).state;
  assert.deepEqual(s.tasks.at(-1)!.progress, { pct: 30, line: "Writing the slime's walk code" });
  // Same status, new progress: a change, not a no-op.
  s = ok(setTaskStatus(s, { taskId: "co-1", status: "doing", progress: { pct: 60, line: "Testing the change" } })).state;
  assert.equal(s.tasks.at(-1)!.progress!.pct, 60);
  s = ok(setTaskStatus(s, { taskId: "co-1", status: "review", gate: pass })).state;
  s = ok(setTaskStatus(s, { taskId: "co-1", status: "done", gate: pass, changes: ["The slime walks half as fast"], evidence })).state;
  const t = s.tasks.at(-1)!;
  assert.deepEqual(t.changes, ["The slime walks half as fast"]);
  assert.deepEqual(t.evidence, evidence);
});

test("T-47: rework drops the old result's changes and evidence; bad records are refused", () => {
  let s = ok(addTask(ok(approvePlan(withPlan(party()), { actorId: "m1" })).state, { task })).state;
  s = ok(setTaskStatus(s, { taskId: "co-1", status: "doing" })).state;
  s = ok(setTaskStatus(s, { taskId: "co-1", status: "failed", gate: { build: "fail" }, changes: ["Tried a slower walk"], evidence: { mode: "dry", frames: [] } })).state;
  assert.equal(s.tasks.at(-1)!.evidence!.mode, "dry");
  s = ok(setTaskStatus(s, { taskId: "co-1", status: "doing" })).state;
  assert.equal(s.tasks.at(-1)!.changes, undefined);
  assert.equal(s.tasks.at(-1)!.evidence, undefined);
  err(setTaskStatus(s, { taskId: "co-1", status: "doing", changes: Array.from({ length: 9 }, (_, i) => `change ${i}`) }), "invalid-input");
  err(setTaskStatus(s, { taskId: "co-1", status: "doing", evidence: { mode: "maybe", frames: [] } as never }), "invalid-input");
});
