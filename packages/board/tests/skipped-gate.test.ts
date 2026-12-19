// T-38: an engine with no headless playtest (Roblox) reports the playtest
// gate as skipped; a task is then done when build and reviewer pass. Only a
// skipped playtest counts: a skipped build or reviewer never does.
import { test } from "node:test";
import assert from "node:assert/strict";
import { approvePlan, setTaskStatus } from "../src/index.ts";
import { err, ok, party, withPlan } from "./helpers.ts";

test("a skipped playtest with build and reviewer passing is done; anything else is not", () => {
  let s = ok(approvePlan(withPlan(party()), { actorId: "m1" })).state;
  s = ok(setTaskStatus(s, { taskId: "t1", status: "doing" })).state;
  s = ok(setTaskStatus(s, { taskId: "t1", status: "review", gate: { build: "pass", playtest: "skipped" } })).state;
  err(setTaskStatus(s, { taskId: "t1", status: "done" }), "gates-not-passed");
  err(setTaskStatus(s, { taskId: "t1", status: "done", gate: { reviewer: "skipped" as never } }), "invalid-input");
  const r = ok(setTaskStatus(s, { taskId: "t1", status: "done", gate: { reviewer: "pass" } }));
  assert.equal(r.state.tasks[0].status, "done");
  assert.deepEqual(r.state.tasks[0].gate, { build: "pass", playtest: "skipped", reviewer: "pass" });
});
