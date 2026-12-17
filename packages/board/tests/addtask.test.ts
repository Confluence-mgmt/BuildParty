import { test } from "node:test";
import assert from "node:assert/strict";
import { addTask, approvePlan, setTaskStatus } from "../src/index.ts";
import { err, ok, party, withPlan } from "./helpers.ts";

const task = { id: "co-1", laneId: "combat", title: "Make the slime slower", acceptance: ["the slime moves slower"], agent: "lane:combat" };

test("T-21 addTask: one task in an existing lane keeps the plan approved", () => {
  const s = ok(approvePlan(withPlan(party()), { actorId: "m1" })).state;
  const r = ok(addTask(s, { task }));
  assert.equal(r.state.party.planApproved, true, "a call-out task does not reopen the plan");
  assert.deepEqual(r.state.tasks.at(-1), { ...task, status: "todo" });
  assert.deepEqual(r.events, [{ type: "task-added", taskId: "co-1", laneId: "combat", laneAdded: false }]);
  // Work on it can start at once.
  ok(setTaskStatus(r.state, { taskId: "co-1", status: "doing" }));
});

test("T-21 addTask: a new lane is held by the Director", () => {
  const r = ok(addTask(party(), { task: { ...task, laneId: "callouts" }, lane: { id: "callouts", name: "Call-outs" } }));
  assert.deepEqual(r.state.lanes.at(-1), { id: "callouts", name: "Call-outs", ownerId: "director" });
  assert.equal(r.events[0].type === "task-added" && r.events[0].laneAdded, true);
});

test("T-21 addTask: refusals", () => {
  const s = withPlan(party());
  err(addTask(s, { task: { ...task, id: "t1" } }), "duplicate-id");
  err(addTask(s, { task: { ...task, laneId: "nope" } }), "unknown-lane");
  err(addTask(s, { task, lane: { id: "combat", name: "Again" } }), "duplicate-id");
  err(addTask(s, { task, lane: { id: "callouts", name: "Call-outs" } }), "task-lane-mismatch");
  err(addTask(s, { task: { ...task, acceptance: [] } }), "invalid-input");
});
